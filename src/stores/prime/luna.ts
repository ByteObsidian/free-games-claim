import { browser } from 'wxt/browser';
import { NetworkFailureError, StoreMarkupError } from '@/src/core/http.ts';
import {
  StoreId,
  type GameOffer,
  type PrimeExternalStore,
} from '@/src/core/models.ts';
import {
  hasAccessFor,
  isLunaRegionalHost,
  LUNA_REGIONAL_HOSTS,
  type AccessGroup,
  type GatedToggleKey,
  type LunaRegionalHost,
} from '@/src/core/permissions.ts';

export const LUNA_DEFAULT_ORIGIN = 'https://luna.amazon.com';
export const PRIME_LEGACY_HOME_URL = 'https://gaming.amazon.com/home';

export const ALL_LUNA_HOSTS: readonly string[] = [
  'luna.amazon.com',
  ...LUNA_REGIONAL_HOSTS,
];

// Operation name and $pageSize variable are required by Luna's GraphQL schema for eligibility fields.
const PRIME_FREE_GAMES_GQL = `query PrimeFreeGames($pageSize: Int) {
  currentUser { isSignedIn isAmazonPrime isTwitchPrime }
  games: items(collectionType: FREE_GAMES, pageSize: $pageSize) {
    items {
      id isFGWP isDirectEntitlement
      assets { title externalClaimLink cardMedia { defaultMedia { src1x } } }
      offers { id endTime offerSelfConnection { eligibility { offerState isClaimed canClaim } } }
    }
  }
}`;

export const PRIME_EXTERNAL_TOGGLE_KEYS: Record<PrimeExternalStore, GatedToggleKey> = {
  AmazonGames: 'primeGamingClaimAmazonGames',
  Epic: 'primeGamingClaimEpic',
  GOG: 'primeGamingClaimGog',
  Windows: 'primeGamingClaimWindows',
  Legacy: 'primeGamingClaimLegacy',
};

export const PRIME_EXTERNAL_STORE_LABELS: Record<PrimeExternalStore, string> = {
  AmazonGames: 'Amazon Games',
  Epic: 'Epic',
  GOG: 'GOG',
  Windows: 'Microsoft Store',
  Legacy: 'Legacy Games',
};

export function resolveActiveLunaOrigin(
  storedRegionalHost: string | null | undefined,
  grantedGroups: ReadonlySet<AccessGroup>,
): string {
  if (isLunaRegionalHost(storedRegionalHost) && grantedGroups.has(storedRegionalHost)) {
    return `https://${storedRegionalHost}`;
  }
  return LUNA_DEFAULT_ORIGIN;
}

export function primeLoginUrl(storedRegionalHost?: string | null): string {
  if (isLunaRegionalHost(storedRegionalHost)) {
    return `https://${storedRegionalHost}/claims/home`;
  }
  return `${LUNA_DEFAULT_ORIGIN}/claims/home`;
}

export async function installLunaOriginRules(): Promise<void> {
  if (!browser.declarativeNetRequest?.updateSessionRules) return;
  const extHost = new URL(browser.runtime.getURL('/')).host;
  const ruleIds = ALL_LUNA_HOSTS.map((_, idx) => idx + 1);
  const addRules = ALL_LUNA_HOSTS.map((host, idx) => ({
    id: idx + 1,
    priority: 1,
    action: {
      type: 'modifyHeaders' as const,
      requestHeaders: [
        { header: 'origin', operation: 'set' as const, value: `https://${host}` },
      ],
    },
    condition: {
      urlFilter: `|https://${host}/graphql|`,
      initiatorDomains: [extHost],
      resourceTypes: ['xmlhttprequest' as const],
      requestMethods: ['post' as const],
    },
  }));

  await browser.declarativeNetRequest.updateSessionRules({
    removeRuleIds: ruleIds,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    addRules: addRules as any,
  });
}

export function extractLunaCsrfToken(html: string): string | null {
  const inputMatch = html.match(/<input[^>]*name=["']csrf-key["'][^>]*>/i);
  if (!inputMatch) return null;
  const valMatch = inputMatch[0].match(/value=["']([^"']+)["']/i);
  return valMatch?.[1]?.trim() || null;
}

export function normalizeLunaClaimUrl(
  rawExternalUrl: string | undefined,
  lunaOrigin: string = LUNA_DEFAULT_ORIGIN,
): string | null {
  if (!rawExternalUrl) return null;
  try {
    const parsed = new URL(rawExternalUrl);
    const cleanedPath = parsed.pathname.replace(/^\/claims(?=\/)/, '').replace(/\/+$/, '');
    if (!/^\/[^/]+\/dp\/[^/]+$/.test(cleanedPath)) return null;
    return `${lunaOrigin}/claims${cleanedPath}`;
  } catch {
    return null;
  }
}

export function detectPrimeExternalStore(claimUrl: string): PrimeExternalStore | null {
  try {
    const match = new URL(claimUrl).pathname.match(/\/claims\/([^/]+)\/dp\//i);
    const slug = (match?.[1] ?? '').toLowerCase();
    if (slug.endsWith('-aga')) return 'AmazonGames';
    if (slug.endsWith('-epic')) return 'Epic';
    if (slug.endsWith('-gog')) return 'GOG';
    if (slug.endsWith('-microsoft')) return 'Windows';
    if (slug.endsWith('-legacy')) return 'Legacy';
    return null;
  } catch {
    return null;
  }
}

export interface PrimeOfferCandidate {
  offer: GameOffer;
  externalStore: PrimeExternalStore | null;
  isLive: boolean;
  isClaimed: boolean | null;
  canClaim: boolean | null;
}

export type PrimeLookupResult =
  | { status: 'signed-out'; candidates: PrimeOfferCandidate[] }
  | { status: 'no-prime'; candidates: PrimeOfferCandidate[] }
  | { status: 'ready'; candidates: PrimeOfferCandidate[] };

export function parsePrimeFreeGamesGraphql(
  payload: unknown,
  lunaOrigin: string = LUNA_DEFAULT_ORIGIN,
): PrimeLookupResult {
  const data = (
    payload as {
      data?: {
        currentUser?: {
          isSignedIn?: boolean;
          isAmazonPrime?: boolean;
          isTwitchPrime?: boolean;
        };
        games?: { items?: unknown };
      };
    } | null
  )?.data;

  const user = data?.currentUser;
  const items = data?.games?.items;
  if (!user || !Array.isArray(items)) {
    throw new StoreMarkupError('Luna GraphQL response missing currentUser or games.items');
  }

  const candidates: PrimeOfferCandidate[] = [];
  for (const rawItem of items as Array<{
    isFGWP?: boolean;
    assets?: {
      title?: string;
      externalClaimLink?: string;
      cardMedia?: { defaultMedia?: { src1x?: string } };
    };
    offers?: Array<{
      endTime?: string;
      offerSelfConnection?: {
        eligibility?: {
          offerState?: string;
          isClaimed?: boolean | null;
          canClaim?: boolean | null;
        } | null;
      } | null;
    }>;
  }>) {
    const title = rawItem.assets?.title?.trim();
    if (!title) continue;
    const claimLink =
      normalizeLunaClaimUrl(rawItem.assets?.externalClaimLink, lunaOrigin) ??
      `${lunaOrigin}/claims/home`;
    const externalStore = detectPrimeExternalStore(claimLink);
    const primaryOffer = rawItem.offers?.[0];
    const elig = primaryOffer?.offerSelfConnection?.eligibility;
    const isClaimed = typeof elig?.isClaimed === 'boolean' ? elig.isClaimed : null;
    const canClaim = typeof elig?.canClaim === 'boolean' ? elig.canClaim : null;
    const isLive = !elig?.offerState || elig.offerState === 'LIVE';

    candidates.push({
      offer: {
        title,
        platform: StoreId.Prime,
        link: claimLink,
        img: rawItem.assets?.cardMedia?.defaultMedia?.src1x || '/icon/128.png',
        ...(externalStore ? { store: PRIME_EXTERNAL_STORE_LABELS[externalStore] } : {}),
        ...(primaryOffer?.endTime ? { endDate: primaryOffer.endTime } : {}),
        ...(isClaimed === true ? { claimed: true } : {}),
      },
      externalStore,
      isLive,
      isClaimed,
      canClaim,
    });
  }

  if (user.isSignedIn === false) {
    return { status: 'signed-out', candidates };
  }

  const hasPrime = user.isAmazonPrime === true || user.isTwitchPrime === true;
  const anyClaimable = candidates.some((c) => c.canClaim === true);
  if (user.isSignedIn === true && !hasPrime && !anyClaimable) {
    return { status: 'no-prime', candidates };
  }

  if (candidates.length > 0 && !candidates.some((c) => c.isClaimed !== null)) {
    throw new StoreMarkupError('Luna GraphQL returned null eligibility across all offers');
  }

  return { status: 'ready', candidates };
}

export async function fetchPrimeGraphqlLookup(
  lunaOrigin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PrimeLookupResult> {
  await installLunaOriginRules();

  let homeRes: Response;
  try {
    homeRes = await fetchImpl(`${lunaOrigin}/claims/home`, {
      credentials: 'include',
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new NetworkFailureError(
      err instanceof Error ? err.message : 'Failed to connect to Luna claims home',
    );
  }

  if (!homeRes.ok) {
    if (homeRes.status >= 500 || homeRes.status === 429) {
      throw new NetworkFailureError(`Luna claims page answered HTTP ${homeRes.status}`);
    }
    throw new StoreMarkupError(`Luna claims page answered HTTP ${homeRes.status}`);
  }

  const landedHost = new URL(homeRes.url || `${lunaOrigin}/claims/home`).hostname.toLowerCase();
  if (!ALL_LUNA_HOSTS.includes(landedHost)) {
    throw new StoreMarkupError(`Luna claims page redirected to unexpected host ${landedHost}`);
  }
  const landedOrigin = `https://${landedHost}`;
  const csrf = extractLunaCsrfToken(await homeRes.text());
  if (!csrf) {
    throw new StoreMarkupError('Luna claims page missing csrf-key input');
  }

  let gqlRes: Response;
  try {
    gqlRes = await fetchImpl(`${landedOrigin}/graphql`, {
      method: 'POST',
      credentials: 'include',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'content-type': 'application/json',
        'csrf-token': csrf,
        'client-id': 'CarboniteApp',
        'prime-gaming-language': 'en-US',
      },
      body: JSON.stringify({
        operationName: 'PrimeFreeGames',
        variables: { pageSize: 999 },
        query: PRIME_FREE_GAMES_GQL,
      }),
    });
  } catch (err) {
    throw new NetworkFailureError(
      err instanceof Error ? err.message : 'Luna GraphQL request failed',
    );
  }

  // On Luna GraphQL, 403 means Origin header rejection rather than rate limit
  if (gqlRes.status === 403) {
    throw new StoreMarkupError('Luna GraphQL rejected Origin with HTTP 403');
  }
  if (!gqlRes.ok) {
    throw new NetworkFailureError(`Luna GraphQL answered HTTP ${gqlRes.status}`);
  }

  return parsePrimeFreeGamesGraphql(await gqlRes.json(), landedOrigin);
}

export function selectClaimablePrimeOffers(
  candidates: readonly PrimeOfferCandidate[],
  enabledStores: ReadonlySet<PrimeExternalStore>,
  grantedGroups: ReadonlySet<AccessGroup>,
): GameOffer[] {
  return candidates
    .filter(
      (c) =>
        c.isClaimed === false &&
        c.isLive &&
        c.externalStore !== null &&
        enabledStores.has(c.externalStore) &&
        hasAccessFor(PRIME_EXTERNAL_TOGGLE_KEYS[c.externalStore], grantedGroups),
    )
    .map((c) => c.offer);
}

export async function probeLunaGeoRedirect(
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(`${LUNA_DEFAULT_ORIGIN}/claims/home`, {
      credentials: 'include',
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
    });
    return res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
  } catch {
    return false;
  }
}

export function extractRegionalHostFromTabUrl(url: string | undefined): LunaRegionalHost | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return isLunaRegionalHost(host) ? host : null;
  } catch {
    return null;
  }
}
