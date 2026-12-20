import { parse as parseHtml } from 'node-html-parser';
import { ensureStoreResponse, requestWithRetry, StoreMarkupError } from '@/src/core/http.ts';
import {
  StoreId,
  type GameOffer,
  type SkipMatch,
  type SkipPreferences,
  type SkipTagKey,
  type SteamGameTraits,
} from '@/src/core/models.ts';

export const STEAM_FREE_SEARCH_URL =
  'https://store.steampowered.com/search/?sort_by=Price_ASC&maxprice=free&category1=998&specials=1&ndl=1';
export const STEAM_USERDATA_URL = 'https://store.steampowered.com/dynamicstore/userdata/';
export const STEAM_SESSION_PROBE_URL = 'https://store.steampowered.com/about/';
export const STEAM_GET_ITEMS_URL =
  'https://api.steampowered.com/IStoreBrowseService/GetItems/v1/';
export const STEAM_LOGIN_URL = 'https://store.steampowered.com/login/';

const RATING_TTL_MS = 24 * 60 * 60 * 1000;

export const STEAM_RATING_TIERS = [
  { threshold: 90, label: 'Very Positive' },
  { threshold: 80, label: 'Very Positive' },
  { threshold: 70, label: 'Mostly Positive' },
  { threshold: 60, label: 'Mixed' },
  { threshold: 50, label: 'Mixed' },
  { threshold: 40, label: 'Mixed' },
  { threshold: 20, label: 'Mostly Negative' },
] as const;

export const STEAM_SKIP_TAGS: ReadonlyArray<{
  key: SkipTagKey;
  steamId: number;
  label: string;
}> = [
  { key: 'horror', steamId: 1667, label: 'Horror' },
  { key: 'anime', steamId: 4085, label: 'Anime' },
  { key: 'visualNovel', steamId: 3799, label: 'Visual Novel' },
  { key: 'datingSim', steamId: 9551, label: 'Dating Sim' },
  { key: 'earlyAccess', steamId: 493, label: 'Early Access' },
  { key: 'casual', steamId: 597, label: 'Casual' },
  { key: 'puzzle', steamId: 1664, label: 'Puzzle' },
  { key: 'simulation', steamId: 599, label: 'Simulation' },
  { key: 'strategy', steamId: 9, label: 'Strategy' },
  { key: 'sports', steamId: 701, label: 'Sports' },
  { key: 'racing', steamId: 699, label: 'Racing' },
  { key: 'shooter', steamId: 1774, label: 'Shooter' },
  { key: 'survival', steamId: 1662, label: 'Survival' },
  { key: 'mmo', steamId: 128, label: 'Massively Multiplayer' },
];

export function extractSteamAppId(link: string): number | null {
  try {
    const match = new URL(link).pathname.match(/\/app\/(\d+)/);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

export function cleanSteamLink(href: string): string {
  try {
    const parsed = new URL(href, 'https://store.steampowered.com');
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return href;
  }
}

function parseIntListJson(raw: string | undefined): number[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((n): n is number => typeof n === 'number' && Number.isInteger(n));
  } catch {
    return null;
  }
}

export interface ParsedSteamSearch {
  games: GameOffer[];
  loggedIn: boolean | null;
  country: string | null;
}

export function parseSteamSearchHtml(html: string): ParsedSteamSearch {
  const root = parseHtml(html);
  const container = root.querySelector('div#search_result_container');
  if (!container) {
    throw new StoreMarkupError('Steam search page missing div#search_result_container');
  }

  const globalActions = root.querySelector('#global_actions');
  const loggedIn = globalActions ? Boolean(globalActions.querySelector('#account_pulldown')) : null;

  let country: string | null = null;
  const appConfigRaw = root.querySelector('#application_config')?.getAttribute('data-config');
  if (appConfigRaw) {
    try {
      const cfg = JSON.parse(appConfigRaw) as { COUNTRY?: unknown };
      if (typeof cfg.COUNTRY === 'string' && /^[A-Z]{2}$/.test(cfg.COUNTRY)) {
        country = cfg.COUNTRY;
      }
    } catch {
      country = null;
    }
  }

  const games: GameOffer[] = [];
  for (const row of container.querySelectorAll('a.search_result_row')) {
    const rawPrice = row.querySelector('[data-price-final]')?.getAttribute('data-price-final') ?? '';
    if (/^\d+$/.test(rawPrice) && Number(rawPrice) > 0) {
      continue;
    }

    const href = row.getAttribute('href') ?? '';
    const title = row.querySelector('span.title')?.text.trim() ?? '';
    if (!href || !title) continue;

    const imgEl = row.querySelector('img');
    const rawImg =
      imgEl?.getAttribute('src') ||
      imgEl?.getAttribute('data-src') ||
      imgEl?.getAttribute('data-lazy') ||
      '';
    const img = rawImg
      ? new URL(rawImg, 'https://store.steampowered.com').toString()
      : '/icon/128.png';

    const tagIds = parseIntListJson(row.getAttribute('data-ds-tagids'));
    const rawDesc = row.getAttribute('data-ds-descids');
    const contentDescriptorIds =
      tagIds !== null ? (rawDesc == null ? [] : (parseIntListJson(rawDesc) ?? [])) : undefined;

    const traits: SteamGameTraits | undefined =
      tagIds !== null ? { tagIds, contentDescriptorIds } : undefined;

    games.push({
      title,
      platform: StoreId.Steam,
      link: cleanSteamLink(href),
      img,
      ...(traits ? { traits } : {}),
    });
  }

  return { games, loggedIn, country };
}

export function parseSteamOwnedAppIds(payload: unknown): Set<number> | null {
  const arr = (payload as { rgOwnedApps?: unknown } | null)?.rgOwnedApps;
  if (!Array.isArray(arr) || !arr.every((id) => typeof id === 'number')) {
    return null;
  }
  return new Set<number>(arr);
}

export function parseSteamSessionHtml(html: string): boolean | null {
  const root = parseHtml(html);
  const globalActions = root.querySelector('#global_actions');
  if (!globalActions) return null;
  return Boolean(globalActions.querySelector('#account_pulldown'));
}

export async function probeSteamSession(
  fetchImpl: typeof fetch = fetch,
): Promise<boolean | null> {
  try {
    const res = await requestWithRetry(STEAM_SESSION_PROBE_URL, {
      credentials: 'include',
      fetchImpl,
    });
    if (!res.ok) return null;
    return parseSteamSessionHtml(await res.text());
  } catch {
    return null;
  }
}

export async function fetchSteamOwnedAppIds(
  fetchImpl: typeof fetch = fetch,
): Promise<Set<number> | null> {
  try {
    const res = await requestWithRetry(STEAM_USERDATA_URL, {
      credentials: 'include',
      fetchImpl,
    });
    if (!res.ok) return null;
    return parseSteamOwnedAppIds(await res.json());
  } catch {
    return null;
  }
}

export function applySteamOwnership(
  games: readonly GameOffer[],
  ownedIds: ReadonlySet<number> | null,
  previousGames: readonly GameOffer[],
): GameOffer[] {
  const prevClaimedLinks = new Set(
    previousGames.filter((g) => g.claimed).map((g) => g.link),
  );
  return games.map((game) => {
    const appId = extractSteamAppId(game.link);
    const isOwned =
      ownedIds !== null
        ? Boolean(appId !== null && ownedIds.has(appId))
        : prevClaimedLinks.has(game.link);
    return isOwned ? { ...game, claimed: true } : game;
  });
}

export function parseSteamAiDisclosures(payload: unknown): Map<number, boolean> {
  const items = (
    payload as { response?: { store_items?: unknown } } | null
  )?.response?.store_items;
  if (!Array.isArray(items)) {
    throw new StoreMarkupError('Steam GetItems missing response.store_items');
  }
  const map = new Map<number, boolean>();
  for (const item of items as Array<{
    success?: number;
    appid?: number;
    extra_details?: { content_survey_ai_notes?: unknown } | null;
  }>) {
    if (
      item?.success === 1 &&
      typeof item.appid === 'number' &&
      item.extra_details &&
      typeof item.extra_details === 'object'
    ) {
      const notes = item.extra_details.content_survey_ai_notes;
      map.set(item.appid, typeof notes === 'string' && notes.trim() !== '');
    }
  }
  return map;
}

export async function fetchSteamAiDisclosures(
  appIds: readonly number[],
  country: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<Map<number, boolean>> {
  if (appIds.length === 0) return new Map();
  const input = {
    ids: appIds.map((appid) => ({ appid })),
    context: { language: 'english', country_code: country ?? 'US' },
    data_request: { include_extra_details: true },
  };
  const url = `${STEAM_GET_ITEMS_URL}?input_json=${encodeURIComponent(JSON.stringify(input))}`;
  const res = ensureStoreResponse(await requestWithRetry(url, { fetchImpl }), 'Steam GetItems API');
  return parseSteamAiDisclosures(await res.json());
}

export function parseReviewPercentFromStoreHtml(html: string): number | null | undefined {
  const root = parseHtml(html);
  const extractPct = (tooltip: string | undefined): number | undefined => {
    if (!tooltip) return undefined;
    const m = tooltip.match(/(\d{1,3})\s*%/);
    if (!m) return undefined;
    const n = Number(m[1]);
    return n >= 0 && n <= 100 ? n : undefined;
  };

  const globalSummary = root
    .querySelector('.outlier_totals.global .game_review_summary')
    ?.getAttribute('data-tooltip-html');
  const fromGlobal = extractPct(globalSummary);
  if (fromGlobal !== undefined) return fromGlobal;

  for (const row of root.querySelectorAll('.user_reviews_summary_row')) {
    if (row.querySelector('.subtitle.all')) {
      const pct = extractPct(row.getAttribute('data-tooltip-html'));
      if (pct !== undefined) return pct;
    }
  }
  return undefined;
}

export async function fetchSteamPositivePercent(
  appId: number,
  fetchImpl: typeof fetch = fetch,
): Promise<number | null> {
  try {
    const pageRes = await requestWithRetry(`https://store.steampowered.com/app/${appId}/`, {
      credentials: 'include',
      fetchImpl,
    });
    if (pageRes.ok) {
      const pct = parseReviewPercentFromStoreHtml(await pageRes.text());
      if (pct !== undefined) return pct;
    }
  } catch {
    // Fallback to JSON API
  }

  const apiRes = ensureStoreResponse(
    await requestWithRetry(
      `https://store.steampowered.com/appreviews/${appId}?json=1&language=all&purchase_type=all&num_per_page=0`,
      { fetchImpl },
    ),
    'Steam AppReviews API',
  );
  const json = (await apiRes.json()) as {
    success?: number;
    query_summary?: { total_reviews?: number; total_positive?: number };
  };
  if (json?.success !== 1) {
    throw new StoreMarkupError('Steam AppReviews returned success !== 1');
  }
  const total = json.query_summary?.total_reviews ?? 0;
  const positive = json.query_summary?.total_positive ?? 0;
  if (!Number.isFinite(total) || total <= 0) return null;
  return (positive / total) * 100;
}

export async function enrichSteamGameTraits(
  games: readonly GameOffer[],
  previousGames: readonly GameOffer[],
  options: {
    needAi: boolean;
    needRatings: boolean;
    country: string | null;
    now?: Date;
    fetchImpl?: typeof fetch;
  },
): Promise<GameOffer[]> {
  const { needAi, needRatings, country, now = new Date(), fetchImpl = fetch } = options;
  const prevByLink = new Map(previousGames.map((g) => [g.link, g]));

  const merged: GameOffer[] = games.map((game) => {
    const prev = prevByLink.get(game.link);
    if (!prev?.traits) return game;
    const prevRatingFresh =
      prev.traits.ratingAt &&
      now.getTime() - Date.parse(prev.traits.ratingAt) < RATING_TTL_MS;
    return {
      ...game,
      traits: {
        ...game.traits,
        ...(prev.traits.aiDisclosure !== undefined
          ? { aiDisclosure: prev.traits.aiDisclosure }
          : {}),
        ...(prevRatingFresh && prev.traits.positivePercent !== undefined
          ? {
              positivePercent: prev.traits.positivePercent,
              ratingAt: prev.traits.ratingAt,
            }
          : {}),
      },
    };
  });

  if (needAi) {
    const missingAiIds = merged
      .filter((g) => !g.claimed && g.traits?.aiDisclosure === undefined)
      .map((g) => extractSteamAppId(g.link))
      .filter((id): id is number => id !== null);

    if (missingAiIds.length > 0) {
      try {
        const disclosures = await fetchSteamAiDisclosures(missingAiIds, country, fetchImpl);
        for (let i = 0; i < merged.length; i++) {
          const id = extractSteamAppId(merged[i].link);
          if (id !== null && disclosures.has(id)) {
            merged[i] = {
              ...merged[i],
              traits: { ...merged[i].traits, aiDisclosure: disclosures.get(id) },
            };
          }
        }
      } catch {
        // Leave undefined -> never skips on lookup failure
      }
    }
  }

  if (needRatings) {
    for (let i = 0; i < merged.length; i++) {
      const g = merged[i];
      if (g.claimed || g.traits?.positivePercent !== undefined) continue;
      const id = extractSteamAppId(g.link);
      if (id === null) continue;
      try {
        const pct = await fetchSteamPositivePercent(id, fetchImpl);
        merged[i] = {
          ...merged[i],
          traits: {
            ...g.traits,
            positivePercent: pct,
            ratingAt: now.toISOString(),
          },
        };
      } catch {
        // Leave undefined -> never skips on lookup failure
      }
    }
  }

  return merged;
}

export function evaluateSkipRules(
  game: Pick<GameOffer, 'platform' | 'traits'>,
  prefs: SkipPreferences,
): SkipMatch | null {
  if (game.platform !== StoreId.Steam || !game.traits) return null;
  const { traits } = game;

  if (prefs.aiDisclosed && traits.aiDisclosure === true) {
    return { rule: 'ai' };
  }

  if (
    prefs.mature &&
    Array.isArray(traits.contentDescriptorIds) &&
    traits.contentDescriptorIds.some((id) => id >= 1 && id <= 5)
  ) {
    return { rule: 'mature' };
  }

  if (prefs.minPositivePercent !== null && traits.positivePercent !== undefined) {
    if (traits.positivePercent === null || traits.positivePercent < prefs.minPositivePercent) {
      return { rule: 'rating' };
    }
  }

  if (prefs.tags.length > 0 && Array.isArray(traits.tagIds)) {
    for (const tagKey of prefs.tags) {
      const def = STEAM_SKIP_TAGS.find((t) => t.key === tagKey);
      if (def && traits.tagIds.includes(def.steamId)) {
        return { rule: 'tag', tag: tagKey };
      }
    }
  }

  return null;
}

export function hasActiveSkipRules(prefs: SkipPreferences): boolean {
  return (
    prefs.aiDisclosed ||
    prefs.mature ||
    prefs.minPositivePercent !== null ||
    prefs.tags.length > 0
  );
}
