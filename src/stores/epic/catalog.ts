import {
  ensureStoreResponse,
  NetworkFailureError,
  requestWithRetry,
  StoreMarkupError,
} from '@/src/core/http.ts';
import { StoreId, type GameOffer } from '@/src/core/models.ts';

export const EPIC_PROMOTIONS_URL =
  'https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=en-US';
export const EPIC_STORE_ROOT_URL = 'https://store.epicgames.com/';
export const EPIC_PRODUCT_BASE_URL = 'https://store.epicgames.com/en-US';
export const EPIC_FREE_HUB_URL = 'https://store.epicgames.com/en-US/free-games';
export const EPIC_GRAPHQL_URL = 'https://store.epicgames.com/graphql';
export const EPIC_MOBILE_DISCOVER_URL =
  'https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home';
export const EPIC_LOGIN_URL = 'https://www.epicgames.com/id/login';
export const EPIC_ACCOUNT_SESSION_URL = 'https://www.epicgames.com/id/api/account';

const MOBILE_SLUG_REGEX = /-(?:android|ios)-[0-9a-f]{6}$/i;
const PRODUCT_KEY_REGEX = /\/(p|bundle)\/([^/?#]+)/i;
const STANDARD_RETRY_MS = 24 * 60 * 60 * 1000;
const ENDING_SOON_RETRY_MS = 3 * 60 * 60 * 1000;
const EXTRA_SOURCE_DEADLINE_MS = 15_000;

const EPIC_FREE_SALES_QUERY = `query searchStoreQuery($count: Int, $start: Int, $country: String!) {
  Catalog {
    searchStore(onSale: true, priceRange: "[0, 0]", count: $count, start: $start, sortBy: "currentPrice", sortDir: "ASC", country: $country) {
      elements {
        title description offerType productSlug countriesBlacklist
        categories { path }
        offerMappings { pageSlug pageType }
        catalogNs { mappings(pageType: "productHome") { pageSlug } }
        keyImages { type url }
        price(country: $country) { totalPrice { discountPrice originalPrice } lineOffers { appliedRules { endDate } } }
        promotions { promotionalOffers { promotionalOffers { startDate endDate discountSetting { discountPercentage } } } }
      }
      paging { count total }
    }
  }
}`;

interface RawEpicElement {
  title?: string;
  description?: string;
  offerType?: string;
  productSlug?: string | null;
  countriesBlacklist?: string[] | null;
  categories?: Array<{ path?: string } | null> | null;
  offerMappings?: Array<{ pageSlug?: string | null; pageType?: string | null } | null> | null;
  catalogNs?: { mappings?: Array<{ pageSlug?: string | null } | null> | null } | null;
  keyImages?: Array<{ type?: string; url?: string } | null> | null;
  price?: {
    totalPrice?: { discountPrice?: number; originalPrice?: number } | null;
    lineOffers?: Array<{ appliedRules?: Array<{ endDate?: string | null } | null> | null } | null> | null;
  } | null;
  promotions?: {
    promotionalOffers?: Array<{
      promotionalOffers?: Array<{
        startDate?: string;
        endDate?: string;
        discountSetting?: { discountPercentage?: number };
      }>;
    }>;
    upcomingPromotionalOffers?: Array<{
      promotionalOffers?: Array<{
        startDate?: string;
        endDate?: string;
        discountSetting?: { discountPercentage?: number };
      }>;
    }>;
  } | null;
}

export function cleanEpicSlug(candidate: string | null | undefined): string {
  if (!candidate) return '';
  const trimmed = candidate.trim().replace(/^\/+|\/+$/g, '');
  return trimmed.split('/')[0] ?? '';
}

export function isEpicMobileSlug(slug: string): boolean {
  return MOBILE_SLUG_REGEX.test(slug);
}

export function extractEpicSlug(element: RawEpicElement): string {
  const candidates: Array<string | null | undefined> = [
    ...(element.catalogNs?.mappings ?? []).map((m) => m?.pageSlug),
    ...(element.offerMappings ?? []).map((m) => m?.pageSlug),
    element.productSlug,
  ];
  for (const raw of candidates) {
    const slug = cleanEpicSlug(raw);
    if (slug) return slug;
  }
  return '';
}

export function epicProductKey(url: string): string | null {
  try {
    const parsed = new URL(url);
    const match = parsed.pathname.match(PRODUCT_KEY_REGEX);
    return match ? `${match[1].toLowerCase()}/${match[2].toLowerCase()}` : null;
  } catch {
    return null;
  }
}

export function withEpicLocaleParam(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.endsWith('epicgames.com')) {
      parsed.searchParams.set('lang', 'en-US');
      return parsed.toString();
    }
    return url;
  } catch {
    return url;
  }
}

export function optimizeCardArtUrl(imgUrl: string): string {
  if (!imgUrl || imgUrl.startsWith('/') || imgUrl.startsWith('data:')) return imgUrl;
  try {
    const parsed = new URL(imgUrl);
    if (parsed.hostname === 'cdn1.epicgames.com' && !parsed.searchParams.has('resize')) {
      parsed.searchParams.set('resize', '1');
      parsed.searchParams.set('w', '640');
      parsed.searchParams.set('quality', 'high');
      return parsed.toString();
    }
    return imgUrl;
  } catch {
    return imgUrl;
  }
}

function selectEpicArtwork(keyImages: RawEpicElement['keyImages']): string {
  const list = (keyImages ?? []).filter((img): img is { type?: string; url?: string } => Boolean(img?.url));
  return (
    list.find((img) => img.type === 'OfferImageWide')?.url ??
    list.find((img) => img.type === 'Thumbnail')?.url ??
    list[0]?.url ??
    '/icon/128.png'
  );
}

function normalizeValidDate(iso: string | null | undefined): string | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms) || ms <= 0) return undefined;
  return new Date(ms).toISOString();
}

function buildEpicOffer(
  element: RawEpicElement,
  opts: {
    future?: boolean;
    startDate?: string;
    endDate?: string;
    country?: string | null;
  } = {},
): GameOffer {
  const slug = extractEpicSlug(element);
  const isBundle =
    Array.isArray(element.categories) &&
    element.categories.some((cat) => cat?.path === 'bundles');
  const link = slug
    ? `${EPIC_PRODUCT_BASE_URL}/${isBundle ? 'bundle' : 'p'}/${slug}`
    : EPIC_FREE_HUB_URL;

  const blocked =
    Boolean(opts.country) &&
    Array.isArray(element.countriesBlacklist) &&
    element.countriesBlacklist.some(
      (code) => typeof code === 'string' && code.toUpperCase() === opts.country!.toUpperCase(),
    );

  return {
    title: element.title?.trim() || slug || 'Epic Free Game',
    platform: StoreId.Epic,
    link,
    img: selectEpicArtwork(element.keyImages),
    ...(element.description?.trim() ? { description: element.description.trim() } : {}),
    ...(normalizeValidDate(opts.startDate) ? { startDate: normalizeValidDate(opts.startDate) } : {}),
    ...(normalizeValidDate(opts.endDate) ? { endDate: normalizeValidDate(opts.endDate) } : {}),
    ...(opts.future ? { future: true } : {}),
    ...(blocked ? { unavailable: true } : {}),
  };
}

export function parseEpicPromotionsPayload(payload: unknown): {
  current: GameOffer[];
  upcoming: GameOffer[];
} {
  const elements = (
    payload as { data?: { Catalog?: { searchStore?: { elements?: unknown } } } } | null
  )?.data?.Catalog?.searchStore?.elements;

  if (!Array.isArray(elements)) {
    throw new StoreMarkupError('Epic promotions feed missing Catalog.searchStore.elements');
  }

  const current: GameOffer[] = [];
  const currentTitles = new Set<string>();

  for (const item of elements as RawEpicElement[]) {
    const discountPrice = item?.price?.totalPrice?.discountPrice;
    const activePromos = item?.promotions?.promotionalOffers ?? [];
    if (discountPrice === 0 && activePromos.length > 0) {
      const offerWindow = activePromos[0]?.promotionalOffers?.[0];
      const offer = buildEpicOffer(item, {
        startDate: offerWindow?.startDate,
        endDate: offerWindow?.endDate,
      });
      current.push(offer);
      currentTitles.add(offer.title);
    }
  }

  const upcoming: GameOffer[] = [];
  for (const item of elements as RawEpicElement[]) {
    const title = item?.title?.trim() ?? '';
    if (currentTitles.has(title)) continue;
    const futureWindow = item?.promotions?.upcomingPromotionalOffers?.[0]?.promotionalOffers?.[0];
    if (futureWindow?.discountSetting?.discountPercentage === 0) {
      upcoming.push(
        buildEpicOffer(item, {
          future: true,
          startDate: futureWindow.startDate,
          endDate: futureWindow.endDate,
        }),
      );
    }
  }

  return { current, upcoming };
}

export async function fetchEpicCuratedFeed(
  fetchImpl: typeof fetch = fetch,
): Promise<{ current: GameOffer[]; upcoming: GameOffer[] }> {
  const response = ensureStoreResponse(
    await requestWithRetry(EPIC_PROMOTIONS_URL, { fetchImpl }),
    'Epic Games API',
  );
  const json: unknown = await response.json();
  return parseEpicPromotionsPayload(json);
}

export async function detectEpicVisitorCountry(
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  try {
    const res = await fetchImpl(EPIC_STORE_ROOT_URL, {
      method: 'HEAD',
      signal: AbortSignal.timeout(5_000),
    });
    const code = res.headers.get('x-egs-edge-ip-country')?.trim().toUpperCase() ?? '';
    return /^[A-Z]{2}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}

export function parseEpicSalesPage(
  payload: unknown,
  country: string | null,
): { offers: GameOffer[]; total: number; rawCount: number } {
  const root = payload as {
    errors?: Array<{ message?: string }>;
    data?: {
      Catalog?: {
        searchStore?: {
          elements?: unknown;
          paging?: { total?: number };
        };
      };
    };
  } | null;

  const searchStore = root?.data?.Catalog?.searchStore;
  if (!Array.isArray(searchStore?.elements)) {
    const errMsg = root?.errors?.[0]?.message ?? '';
    if (/Request failed with status code (401|403|429|5\d\d)\b/.test(errMsg)) {
      throw new NetworkFailureError(`Epic catalog service temporary failure: ${errMsg}`);
    }
    throw new StoreMarkupError('Epic GraphQL sales query returned unexpected payload');
  }

  const elements = searchStore.elements as RawEpicElement[];
  const offers: GameOffer[] = [];

  for (const el of elements) {
    const type = el.offerType ?? '';
    if (type !== 'BASE_GAME' && type !== 'BUNDLE') continue;
    const discountPrice = el.price?.totalPrice?.discountPrice;
    const originalPrice = el.price?.totalPrice?.originalPrice ?? 0;
    if (discountPrice !== 0 || originalPrice <= 0) continue;

    const slug = extractEpicSlug(el);
    if (!slug || isEpicMobileSlug(slug)) continue;

    const promoWindow = el.promotions?.promotionalOffers?.[0]?.promotionalOffers?.[0];
    const fallbackEnd = el.price?.lineOffers?.[0]?.appliedRules?.[0]?.endDate ?? undefined;

    offers.push(
      buildEpicOffer(el, {
        startDate: promoWindow?.startDate,
        endDate: promoWindow?.endDate ?? fallbackEnd,
        country,
      }),
    );
  }

  return {
    offers,
    total: searchStore.paging?.total ?? elements.length,
    rawCount: elements.length,
  };
}

export async function fetchEpicDiscountSales(
  country: string | null,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<GameOffer[]> {
  const collected: GameOffer[] = [];
  let start = 0;
  const pageSize = 40;
  const maxPages = 5;

  for (let page = 0; page < maxPages; page++) {
    const res = ensureStoreResponse(
      await requestWithRetry(EPIC_GRAPHQL_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: EPIC_FREE_SALES_QUERY,
          variables: { count: pageSize, start, country: 'US' },
        }),
        signal,
        fetchImpl,
      }),
      'Epic store search',
    );
    const parsed = parseEpicSalesPage(await res.json(), country);
    collected.push(...parsed.offers);
    start += parsed.rawCount;
    if (parsed.rawCount === 0 || start >= parsed.total) break;
  }

  return collected;
}

export function parseEpicMobileDiscover(
  payload: unknown,
  mobilePlatform: 'android' | 'ios',
  now: Date = new Date(),
): GameOffer[] {
  const modules = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(modules)) {
    throw new StoreMarkupError('Epic mobile discover response missing data array');
  }

  const freeShelf = modules.find(
    (mod): mod is { type?: string; offers?: unknown } =>
      typeof mod === 'object' && mod !== null && (mod as { type?: string }).type === 'freeGame',
  );
  if (!freeShelf) return [];
  if (!Array.isArray(freeShelf.offers)) {
    throw new StoreMarkupError('Epic mobile freeGame module missing offers array');
  }

  const labelSuffix = mobilePlatform === 'android' ? '(Android)' : '(iOS)';
  const results: GameOffer[] = [];

  for (const rawOffer of freeShelf.offers) {
    const content = (
      rawOffer as {
        content?: {
          title?: string;
          mapping?: { slug?: string };
          media?: { card16x9?: { imageSrc?: string }; appIcon?: { imageSrc?: string } };
          purchase?: Array<{
            purchaseType?: string;
            purchaseStateEffectiveDate?: string;
            discount?: { discountEndDate?: string };
          }>;
        };
      } | null
    )?.content;
    if (!content) continue;

    const slug = content.mapping?.slug?.trim() ?? '';
    const baseTitle = content.title?.trim() ?? '';
    const purchases = Array.isArray(content.purchase) ? [...content.purchase] : [];
    if (!slug || !baseTitle || purchases.length === 0) continue;

    purchases.sort(
      (a, b) =>
        (Date.parse(a.purchaseStateEffectiveDate ?? '') || 0) -
        (Date.parse(b.purchaseStateEffectiveDate ?? '') || 0),
    );

    let activeIndex = 0;
    for (let i = 0; i < purchases.length; i++) {
      const effectiveMs = Date.parse(purchases[i].purchaseStateEffectiveDate ?? '');
      if (!Number.isNaN(effectiveMs) && effectiveMs <= now.getTime()) {
        activeIndex = i;
      }
    }

    const activeState = purchases[activeIndex];
    const nextState = purchases[activeIndex + 1];
    if (activeState?.purchaseType !== 'Claim') continue;

    const endDate = normalizeValidDate(
      activeState.discount?.discountEndDate ?? nextState?.purchaseStateEffectiveDate,
    );

    results.push({
      title: `${baseTitle} ${labelSuffix}`,
      platform: StoreId.Epic,
      link: `${EPIC_PRODUCT_BASE_URL}/p/${slug}`,
      img:
        content.media?.card16x9?.imageSrc ||
        content.media?.appIcon?.imageSrc ||
        '/icon/128.png',
      mobilePlatform,
      ...(endDate ? { endDate } : {}),
    });
  }

  return results;
}

export async function fetchEpicMobileGiveaways(
  mobilePlatform: 'android' | 'ios',
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<GameOffer[]> {
  const url = `${EPIC_MOBILE_DISCOVER_URL}?count=10&country=US&locale=en&platform=${mobilePlatform}&start=0&store=EGS`;
  const res = ensureStoreResponse(
    await requestWithRetry(url, { signal, fetchImpl }),
    `Epic mobile (${mobilePlatform})`,
  );
  return parseEpicMobileDiscover(await res.json(), mobilePlatform);
}

export function mergeEpicCatalog(
  curated: readonly GameOffer[],
  extras: readonly GameOffer[],
): GameOffer[] {
  const byKey = new Map<string, GameOffer>();
  const keyOf = (offer: GameOffer) => epicProductKey(offer.link) ?? offer.link;

  for (const offer of curated) {
    byKey.set(keyOf(offer), offer);
  }
  for (const extra of extras) {
    const key = keyOf(extra);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, extra);
    } else if (extra.unavailable && !existing.unavailable) {
      byKey.set(key, { ...existing, unavailable: true });
    }
  }

  return [...byKey.values()];
}

export function decorateEpicClaimStates(
  games: readonly GameOffer[],
  claimedKeys: ReadonlySet<string>,
  unavailableKeys: ReadonlySet<string>,
): GameOffer[] {
  return games.map((game) => {
    const key = epicProductKey(game.link);
    const isClaimed = Boolean(key && claimedKeys.has(key));
    const isUnavailable = !isClaimed && (Boolean(game.unavailable) || Boolean(key && unavailableKeys.has(key)));
    return {
      ...game,
      ...(isClaimed ? { claimed: true } : {}),
      ...(isUnavailable ? { unavailable: true } : {}),
    };
  });
}

export function epicRetryCooldownMs(game: Pick<GameOffer, 'endDate'>, lastAttemptMs: number): number {
  const endMs = game.endDate ? Date.parse(game.endDate) : Number.NaN;
  if (!Number.isNaN(endMs) && endMs - lastAttemptMs > 0 && endMs - lastAttemptMs < STANDARD_RETRY_MS) {
    return ENDING_SOON_RETRY_MS;
  }
  return STANDARD_RETRY_MS;
}

export async function loadEpicExtraSources(options: {
  includeSales: boolean;
  includeAndroid: boolean;
  includeIos: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ extras: GameOffer[]; errors: Error[] }> {
  const { includeSales, includeAndroid, includeIos, fetchImpl = fetch } = options;
  const tasks: Array<Promise<GameOffer[]>> = [];

  const runTimed = async (fn: (signal: AbortSignal) => Promise<GameOffer[]>): Promise<GameOffer[]> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Epic extra source timed out')), EXTRA_SOURCE_DEADLINE_MS);
    try {
      return await fn(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  };

  if (includeSales) {
    tasks.push(
      runTimed(async (signal) => {
        const country = await detectEpicVisitorCountry(fetchImpl);
        return fetchEpicDiscountSales(country, signal, fetchImpl);
      }),
    );
  }
  if (includeAndroid) {
    tasks.push(runTimed((signal) => fetchEpicMobileGiveaways('android', signal, fetchImpl)));
  }
  if (includeIos) {
    tasks.push(runTimed((signal) => fetchEpicMobileGiveaways('ios', signal, fetchImpl)));
  }

  const settled = await Promise.allSettled(tasks);
  const extras: GameOffer[] = [];
  const errors: Error[] = [];

  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      extras.push(...outcome.value);
    } else {
      errors.push(
        outcome.reason instanceof Error ? outcome.reason : new Error(String(outcome.reason)),
      );
    }
  }

  return { extras, errors };
}

function hasEpicIdentityFields(record: Record<string, unknown>): boolean {
  const hasStr = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  return hasStr(record.id) || hasStr(record.accountId) || hasStr(record.displayName);
}

export function isEpicAccountAuthenticated(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const record = payload as Record<string, unknown>;
  if (hasEpicIdentityFields(record)) return true;
  if (record.account && typeof record.account === 'object') {
    return hasEpicIdentityFields(record.account as Record<string, unknown>);
  }
  return false;
}

export async function probeEpicSession(
  fetchImpl: typeof fetch = fetch,
): Promise<boolean | null> {
  try {
    const res = await requestWithRetry(EPIC_ACCOUNT_SESSION_URL, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      timeoutMs: 12_000,
      retryDelaysMs: [],
      fetchImpl,
    });
    if (res.status === 401) return false;
    if (!res.ok) return null;
    const text = (await res.text()).trim();
    if (!text) return false;
    return isEpicAccountAuthenticated(JSON.parse(text));
  } catch {
    return null;
  }
}
