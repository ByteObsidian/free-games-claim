import {
  DISPLAY_STORE_ORDER,
  StoreId,
  type ClaimHistoryItem,
  type ClaimRunProgress,
  type GameOffer,
  type HealthIssue,
  type HealthKind,
  type PendingCode,
  type SkipMatch,
} from '@/src/core/models.ts';
import { STEAM_SKIP_TAGS } from '@/src/stores/steam/catalog.ts';

const SHORT_NAMES: Readonly<Record<string, string>> = {
  [StoreId.Epic]: 'Epic',
  [StoreId.Prime]: 'Prime',
  'Epic Games Store': 'Epic',
  'Amazon Games App': 'Amazon Games',
};

export function shortStoreLabel(name: string): string {
  return SHORT_NAMES[name] ?? name;
}

export function storeAccentSlug(store: StoreId | string): string {
  switch (store) {
    case StoreId.Epic:
      return 'epic';
    case StoreId.Steam:
      return 'steam';
    case StoreId.GOG:
      return 'gog';
    case StoreId.IndieGala:
      return 'indiegala';
    case StoreId.Prime:
      return 'prime';
    default:
      return 'other';
  }
}

export function formatOfferRoute(item: Pick<GameOffer, 'platform' | 'store'>): string {
  const base = shortStoreLabel(item.platform);
  return item.store ? `${base} / ${shortStoreLabel(item.store)}` : base;
}

export function storesPresentInList(items: readonly Pick<GameOffer, 'platform'>[]): StoreId[] {
  return DISPLAY_STORE_ORDER.filter((store) => items.some((item) => item.platform === store));
}

export function countByStore(items: readonly Pick<GameOffer, 'platform'>[]): Map<StoreId, number> {
  const counts = new Map<StoreId, number>();
  for (const item of items) {
    counts.set(item.platform, (counts.get(item.platform) ?? 0) + 1);
  }
  return counts;
}

export function matchesStoreFilter(
  item: Pick<GameOffer, 'platform'>,
  availableChips: readonly StoreId[],
  selectedStores: readonly string[],
): boolean {
  return availableChips.length < 2 || selectedStores.includes(item.platform);
}

export function updateStoreChipSelection(
  availableChips: readonly StoreId[],
  selectedStores: readonly string[],
  clicked: StoreId,
  soloModifier: boolean = false,
): StoreId[] {
  const validSelected = selectedStores.filter((s): s is StoreId =>
    (DISPLAY_STORE_ORDER as readonly string[]).includes(s),
  );
  const activeShown = availableChips.filter((c) => validSelected.includes(c));
  const isSoleActive = activeShown.length === 1 && activeShown[0] === clicked;
  const restoreAllShown = () => [...new Set<StoreId>([...validSelected, ...availableChips])];

  if (soloModifier) {
    if (isSoleActive) return restoreAllShown();
    const offscreen = validSelected.filter((s) => !availableChips.includes(s));
    return [...offscreen, clicked];
  }

  if (validSelected.includes(clicked)) {
    return isSoleActive
      ? restoreAllShown()
      : validSelected.filter((s) => s !== clicked);
  }
  return [...validSelected, clicked];
}

export function sortUnclaimedFirst<T extends Pick<GameOffer, 'claimed'>>(items: readonly T[]): T[] {
  return [
    ...items.filter((item) => item.claimed !== true),
    ...items.filter((item) => item.claimed === true),
  ];
}

export function dropExpiredUpcoming(games: readonly GameOffer[], now: Date = new Date()): GameOffer[] {
  return games.filter((g) => {
    if (!g.endDate) return true;
    const ms = Date.parse(g.endDate);
    return Number.isNaN(ms) || ms > now.getTime();
  });
}

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function isOfferEndingSoon(game: GameOffer, now: Date = new Date()): boolean {
  if (game.future || game.claimed || game.unavailable || !game.endDate) return false;
  const endMs = Date.parse(game.endDate);
  if (Number.isNaN(endMs)) return false;
  const remaining = endMs - now.getTime();
  return remaining > 0 && remaining <= TWENTY_FOUR_HOURS_MS;
}

function formatShortDay(date: Date, now: Date): string {
  const otherYear = date.getFullYear() !== now.getFullYear();
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(otherYear ? { year: 'numeric' } : {}),
  });
}

export function formatOfferWindow(game: GameOffer, now: Date = new Date()): string | null {
  const parseValid = (iso?: string): Date | null => {
    if (!iso) return null;
    const ms = Date.parse(iso);
    return Number.isNaN(ms) || ms <= 0 ? null : new Date(ms);
  };
  const start = parseValid(game.startDate);
  const end = parseValid(game.endDate);

  if (game.future) {
    if (!start) return null;
    return end
      ? `${formatShortDay(start, now)} - ${formatShortDay(end, now)}`
      : `From ${formatShortDay(start, now)}`;
  }
  return end ? `Free until ${formatShortDay(end, now)}` : null;
}

export function cleanOfferSummary(game: GameOffer): string | null {
  const desc = game.description?.trim();
  if (!desc) return null;
  const norm = (s: string) => s.toLocaleLowerCase().replace(/\s+/g, ' ').replace(/[.!\s]+$/, '').trim();
  return norm(desc) === norm(game.title) ? null : desc;
}

export function formatSkipBadge(match: SkipMatch): string {
  switch (match.rule) {
    case 'ai':
      return 'Skipped: AI disclosure';
    case 'mature':
      return 'Skipped: mature content';
    case 'rating':
      return 'Skipped: below min rating';
    case 'tag': {
      const def = STEAM_SKIP_TAGS.find((t) => t.key === match.tag);
      return `Skipped: ${def ? def.label : match.tag}`;
    }
  }
}

export function formatLastCheckedSummary(
  lastCheckAt: string | null | undefined,
  newCount: number,
  now: Date = new Date(),
): string | null {
  if (!lastCheckAt) return null;
  const at = new Date(lastCheckAt);
  if (Number.isNaN(at.getTime())) return null;

  const diffMs = now.getTime() - at.getTime();
  const when =
    diffMs < 60_000
      ? 'Checked just now'
      : at.toDateString() === now.toDateString()
        ? `Checked at ${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        : `Checked ${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;

  const found =
    newCount === 0 ? 'no new games' : newCount === 1 ? '1 new game' : `${newCount} new games`;
  return `${when}, ${found}`;
}

export function formatRunStatus(
  listOnly: boolean,
  progress: ClaimRunProgress | null | undefined,
): string {
  if (progress && progress.total > 0) {
    return `Claiming ${progress.current} of ${progress.total}`;
  }
  return listOnly ? 'Checking...' : 'Claiming...';
}

export function formatHealthBadgeLabel(kind: HealthKind): string {
  switch (kind) {
    case 'network':
      return 'Unreachable';
    case 'changed':
      return 'Store changed';
    case 'captcha':
      return 'Needs captcha';
    case 'action':
      return 'Needs action';
    case 'unfinished':
      return 'Unfinished';
    case 'notFree':
      return 'Not free';
  }
}

export function formatHealthGuidance(
  issue: HealthIssue,
  store: StoreId,
  listOnly: boolean,
): string {
  switch (issue.problem) {
    case 'network':
      return `Could not reach ${store} after retrying. Check that ${store} opens in this browser and is not blocked by a VPN or firewall.`;
    case 'changed':
      return `${store} returned a layout or response this build did not recognize. Report this issue so the parser can be updated.`;
    case 'captcha':
      return `${store} requested a captcha challenge in its open tab. Solve it there and the claim finishes automatically.`;
    case 'action':
      return listOnly
        ? `${store} requires confirmation on the game page (such as age verification). Complete it in the open tab or press Claim on the game card.`
        : `${store} requires confirmation on the game page (such as age verification). Complete it in the open tab or press Try again.`;
    case 'unfinished':
      return listOnly
        ? `A claim on ${store} stopped before confirmation. Press Claim on the game card to retry.`
        : `A claim on ${store} timed out before confirmation. Press Try again or let the next scheduled check retry.`;
    case 'notFree':
      return `${store}'s checkout displayed a non-zero price for a listed giveaway, so no order was placed.`;
  }
}

export function formatPendingCodeNote(entry: PendingCode): string | null {
  if (entry.detail) return entry.detail;
  switch (entry.reason) {
    case 'steam_invalid':
      return 'Steam reported the product key as invalid.';
    case 'steam_used':
      return 'Steam says this key was already activated on another account.';
    case 'steam_rate_limited':
      return 'Steam rate-limited key activations; try again later.';
    case 'steam_region':
      return 'Steam says this title is not available in your region.';
    case 'steam_needs_base':
      return 'Requires owning the base game on Steam first.';
    case 'steam_signed_out':
      return 'Sign in to Steam, then activate this key.';
    case 'steam_unfinished':
      return 'Steam key activation did not complete.';
    case 'steam_failed':
      return 'Steam could not activate this key automatically.';
    case 'gift_not_shown':
      return 'Won on the wheel, waiting to appear in your IndieGala library.';
    case 'gift_no_key':
    case 'key_not_shown':
      return 'Key was not revealed yet on IndieGala.';
    case 'not_steam_key':
      return 'Non-Steam key; redeem on the target platform.';
    default:
      return null;
  }
}

export function matchesSearchQuery(title: string, query: string): boolean {
  const strip = (s: string) =>
    s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase();
  const needle = strip(query.trim());
  return needle === '' || strip(title).includes(needle);
}

export interface HistoryMonthBucket {
  key: string;
  label: string;
  items: ClaimHistoryItem[];
}

export function groupHistoryByMonth(items: readonly ClaimHistoryItem[]): HistoryMonthBucket[] {
  const buckets: HistoryMonthBucket[] = [];
  for (const item of items) {
    const dt = new Date(item.claimedAt);
    if (Number.isNaN(dt.getTime())) continue;
    const key = `${dt.getFullYear()}-${dt.getMonth()}`;
    const last = buckets.at(-1);
    if (last && last.key === key) {
      last.items.push(item);
    } else {
      buckets.push({
        key,
        label: dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
        items: [item],
      });
    }
  }
  return buckets;
}

function escapeCsvField(raw: string): string {
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(formulaSafe)
    ? `"${formulaSafe.replace(/"/g, '""')}"`
    : formulaSafe;
}

export function buildHistoryCsv(items: readonly ClaimHistoryItem[]): string {
  const rows = items.map((item) =>
    [
      item.claimedAt.slice(0, 10),
      item.platform,
      item.store ?? '',
      item.title,
      item.link ?? '',
    ]
      .map(escapeCsvField)
      .join(','),
  );
  return ['date,platform,store,title,link', ...rows].join('\r\n');
}

export function formatHistoryDay(iso: string, now: Date = new Date()): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return formatShortDay(dt, now);
}
