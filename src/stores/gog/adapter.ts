import {
  ensureStoreResponse,
  requestWithRetry,
  StoreAuthError,
  StoreMarkupError,
} from '@/src/core/http.ts';
import { StoreId, type GameOffer } from '@/src/core/models.ts';

export const GOG_HOME_URL = 'https://www.gog.com/';
export const GOG_HOMEPAGE_EN_URL = 'https://www.gog.com/en/';
export const GOG_STATUS_URL = 'https://www.gog.com/giveaway/status';
export const GOG_CLAIM_URL = 'https://www.gog.com/giveaway/claim';
export const GOG_REDEEM_URL = 'https://www.gog.com/en/redeem';
export const GOG_OWNED_GAMES_URL = 'https://www.gog.com/user/data/games';
export const GOG_LOGIN_URL = 'https://www.gog.com/account';

function humanizeSlug(slug: string): string {
  return slug
    .split(/[_-]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

export function parseGogHomepageGiveaway(html: string, now: Date = new Date()): GameOffer | null {
  const scriptMatch = html.match(
    /<script[^>]*id=["']gogcom-store-state["'][^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/i,
  );
  if (!scriptMatch) {
    throw new StoreMarkupError('GOG homepage missing #gogcom-store-state JSON script');
  }

  let state: Record<string, unknown>;
  try {
    state = JSON.parse(scriptMatch[1]) as Record<string, unknown>;
  } catch {
    throw new StoreMarkupError('GOG #gogcom-store-state contained invalid JSON');
  }

  const entries = Object.entries(state);
  const pageEntry = entries.find(([key]) => /\/v1\/pages\/[^/]+$/.test(key.split('?')[0]));
  const sections = (
    pageEntry?.[1] as { body?: { sections?: unknown } } | undefined
  )?.body?.sections;
  if (!Array.isArray(sections)) {
    throw new StoreMarkupError('GOG store state missing page sections array');
  }

  const giveawaySection = sections.find(
    (sec): sec is { sectionType?: string; sectionId?: string } =>
      typeof sec === 'object' &&
      sec !== null &&
      (sec as { sectionType?: string }).sectionType === 'GIVEAWAY_SECTION',
  );
  if (!giveawaySection?.sectionId) {
    return null;
  }

  const sectionData = entries.find(([key]) =>
    key.split('?')[0].endsWith(`/sections/${giveawaySection.sectionId}`),
  );
  const props = (
    sectionData?.[1] as {
      body?: {
        properties?: {
          endDate?: string;
          product?: {
            slug?: string;
            title?: string;
            coverHorizontal?: string;
            image?: string;
          };
        };
      };
    } | undefined
  )?.body?.properties;

  if (!props) {
    throw new StoreMarkupError('GOG giveaway section listed without properties');
  }
  if (!props.product) {
    return null;
  }

  if (props.endDate) {
    const endMs = Date.parse(props.endDate);
    if (!Number.isNaN(endMs) && endMs <= now.getTime()) {
      return null;
    }
  }

  const slug = props.product.slug?.trim() ?? '';
  const title = props.product.title?.trim() || (slug ? humanizeSlug(slug) : 'GOG Giveaway');
  const link = slug ? `https://www.gog.com/en/game/${slug}` : GOG_HOME_URL;
  const img = props.product.coverHorizontal || props.product.image || '/icon/128.png';

  return {
    title,
    platform: StoreId.GOG,
    link,
    img,
    ...(props.endDate ? { endDate: props.endDate } : {}),
  };
}

export async function probeGogSession(
  fetchImpl: typeof fetch = fetch,
): Promise<{ loggedIn: boolean | null; isClaimed: boolean }> {
  const res = await requestWithRetry(GOG_STATUS_URL, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    fetchImpl,
  });

  if (res.status === 401 || res.status === 403) {
    return { loggedIn: false, isClaimed: false };
  }
  if (res.status === 404) {
    return { loggedIn: true, isClaimed: false };
  }
  if (res.status === 200) {
    const raw = await res.text();
    const json = raw.trim() ? (JSON.parse(raw) as { isClaimed?: boolean }) : {};
    return { loggedIn: true, isClaimed: json.isClaimed === true };
  }
  return { loggedIn: null, isClaimed: false };
}

export async function fetchGogGiveawayState(
  fetchImpl: typeof fetch = fetch,
): Promise<{ giveaway: GameOffer | null; loggedIn: boolean }> {
  const homeRes = ensureStoreResponse(
    await requestWithRetry(GOG_HOMEPAGE_EN_URL, { credentials: 'include', fetchImpl }),
    'GOG homepage',
  );
  const giveaway = parseGogHomepageGiveaway(await homeRes.text());

  const statusRes = await requestWithRetry(GOG_STATUS_URL, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    fetchImpl,
  });

  if (statusRes.status === 401 || statusRes.status === 403) {
    if (!giveaway) return { giveaway: null, loggedIn: false };
    throw new StoreAuthError('GOG session unauthorized from background');
  }

  let isClaimed = false;
  if (statusRes.status === 200) {
    const raw = await statusRes.text();
    const parsed = raw.trim() ? (JSON.parse(raw) as { isClaimed?: boolean }) : {};
    isClaimed = parsed.isClaimed === true;
  } else if (statusRes.status !== 404) {
    ensureStoreResponse(statusRes, 'GOG giveaway status');
  }

  return {
    giveaway: giveaway ? { ...giveaway, ...(isClaimed ? { claimed: true } : {}) } : null,
    loggedIn: true,
  };
}

// Must use GET: GOG's CSRF middleware rejects tokenless POST with 403 before checking cookies.
export async function sendGogClaimRequest(
  fetchImpl: typeof fetch = fetch,
): Promise<'claimed' | 'already-claimed' | 'unauthorized' | 'failed'> {
  try {
    const res = await fetchImpl(GOG_CLAIM_URL, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (res.status === 401 || res.status === 403) return 'unauthorized';
    if (!res.ok) return 'failed';

    const text = (await res.text()).trim();
    if (!text) return 'claimed';
    const record = JSON.parse(text) as { message?: string };
    if (Object.keys(record).length === 0) return 'claimed';
    if (typeof record.message === 'string' && /already\s+claimed/i.test(record.message)) {
      return 'already-claimed';
    }
    return 'failed';
  } catch {
    return 'failed';
  }
}

export async function fetchGogOwnedIds(
  fetchImpl: typeof fetch = fetch,
): Promise<Set<number> | null> {
  try {
    const res = await fetchImpl(GOG_OWNED_GAMES_URL, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { owned?: unknown };
    if (!Array.isArray(data.owned)) return null;
    return new Set(data.owned.filter((n): n is number => typeof n === 'number'));
  } catch {
    return null;
  }
}
