export enum StoreId {
  Epic = 'Epic Games',
  Steam = 'Steam',
  GOG = 'GOG',
  IndieGala = 'IndieGala',
  Prime = 'Prime Gaming',
}

export const DISPLAY_STORE_ORDER: readonly StoreId[] = [
  StoreId.Epic,
  StoreId.Prime,
  StoreId.Steam,
  StoreId.GOG,
  StoreId.IndieGala,
];

export enum ScheduleMode {
  Startup = 'browser_start',
  Hourly = 'hourly',
  Every6Hours = 'every_6_hours',
  Every12Hours = 'every_12_hours',
  Daily = 'daily',
}

export enum PopupTab {
  Settings = 'main',
  Games = 'free-games',
  Claimed = 'claimed',
}

export type PrimeExternalStore = 'AmazonGames' | 'Epic' | 'GOG' | 'Windows' | 'Legacy';

export interface SteamGameTraits {
  tagIds?: number[];
  contentDescriptorIds?: number[];
  positivePercent?: number | null;
  ratingAt?: string;
  aiDisclosure?: boolean;
}

export interface GameOffer {
  title: string;
  platform: StoreId;
  link: string;
  img: string;
  description?: string;
  startDate?: string;
  endDate?: string;
  future?: boolean;
  claimed?: boolean;
  unavailable?: boolean;
  store?: string;
  mobilePlatform?: 'android' | 'ios';
  traits?: SteamGameTraits;
}

export interface ClaimHistoryItem {
  title: string;
  platform: StoreId;
  store?: string;
  link?: string;
  img?: string;
  claimedAt: string;
}

export type PendingCodeReason =
  | 'steam_invalid'
  | 'steam_used'
  | 'steam_rate_limited'
  | 'steam_region'
  | 'steam_needs_base'
  | 'steam_signed_out'
  | 'steam_failed'
  | 'steam_unfinished'
  | 'gift_not_shown'
  | 'gift_page_failed'
  | 'gift_no_key'
  | 'not_steam_key'
  | 'key_not_shown';

export interface PendingCode {
  code: string;
  platform: string;
  title: string;
  redeemUrl: string;
  addedAt: string;
  reason?: PendingCodeReason;
  detail?: string;
}

export type HealthKind = 'network' | 'changed' | 'captcha' | 'action' | 'unfinished' | 'notFree';

export interface HealthIssue {
  problem: HealthKind;
  detail: string;
  at: string;
  since?: string;
}

export interface StoreStageHealth {
  lastOkAt: string | null;
  lastError: HealthIssue | null;
}

export interface ClaimRunProgress {
  current: number;
  total: number;
}

export type SkipTagKey =
  | 'horror'
  | 'anime'
  | 'visualNovel'
  | 'datingSim'
  | 'earlyAccess'
  | 'casual'
  | 'puzzle'
  | 'simulation'
  | 'strategy'
  | 'sports'
  | 'racing'
  | 'shooter'
  | 'survival'
  | 'mmo';

export interface SkipPreferences {
  aiDisclosed: boolean;
  mature: boolean;
  minPositivePercent: number | null;
  tags: SkipTagKey[];
}

export type SkipMatch =
  | { rule: 'ai' }
  | { rule: 'mature' }
  | { rule: 'rating' }
  | { rule: 'tag'; tag: SkipTagKey };

export interface WheelPrizeRecord {
  label: string;
  text: string;
  wonAt: string;
}

export type SessionState = boolean | null | undefined;

export interface ActivityEntry {
  at: string;
  text: string;
}

export type RuntimeMessage =
  | { target: 'background'; action: 'claim' }
  | { target: 'background'; action: 'checkOnly' }
  | { target: 'background'; action: 'retryEpicClaim' }
  | { target: 'background'; action: 'claimListedGame'; data: { platform: StoreId; link: string } }
  | { target: 'background'; action: 'updateActive' }
  | { target: 'background'; action: 'updateFrequency' }
  | { target: 'background'; action: 'recheckLogins'; force?: boolean }
  | { target: 'background'; action: 'closeTab' }
  | { target: 'background'; action: 'bringTabToFront' }
  | { target: 'background'; action: 'showStalledCheckout' }
  | { target: 'background'; action: 'epicCheckoutStarted' }
  | { target: 'background'; action: 'epicClaimed'; data: { url: string; note?: string } }
  | { target: 'background'; action: 'epicClaimSignedOut' }
  | { target: 'background'; action: 'epicClaimUnavailable'; data: { url: string } }
  | { target: 'background'; action: 'epicClaimPriced'; data: { url: string } }
  | { target: 'background'; action: 'epicClaimNoProductPage'; data: { url: string } }
  | { target: 'background'; action: 'epicClaimPageError'; data: { url: string } }
  | { target: 'background'; action: 'epicClaimError'; data: { problem: HealthKind; detail: string } }
  | { target: 'background'; action: 'claimConfirmed'; data: { platform: StoreId; title?: string; store?: string } }
  | { target: 'background'; action: 'claimFreeGames'; data: { platform: StoreId; games: GameOffer[]; country?: string | null } }
  | { target: 'background'; action: 'recordHealth'; data: { platform: StoreId; stage: 'check' | 'claim'; ok: boolean; problem?: HealthKind; detail?: string } }
  | { target: 'background'; action: 'recordLogin'; data: { platform: StoreId; loggedIn: boolean; hasPrime?: boolean | null } }
  | { target: 'background'; action: 'pendingCode'; data: { op: 'add'; entry: PendingCode } | { op: 'remove'; key: string } }
  | { target: 'background'; action: 'indieGalaClaimResult'; data: { slug: string; outcome: string } }
  | { target: 'background'; action: 'wheelSignedOut' }
  | { target: 'background'; action: 'wheelSpun'; data: { label: string } }
  | { target: 'background'; action: 'giftKeysRead'; data: { giftUrl: string; keys: Array<{ title: string; key: string | null; isSteam: boolean }> } }
  | { target: 'background'; action: 'steamPassAgeCheck' }
  | { target: 'background'; action: 'steamAddFreeLicense'; data: { subId: number } }
  | { target: 'background'; action: 'steamClaimNoFreeOffer' }
  | { target: 'background'; action: 'steamRegisterKey' }
  | { target: 'background'; action: 'steamKeyResult'; data: { key: string; title: string; outcome: string; products?: string[]; message?: string } }
  | { target: 'content'; action: 'getFreeGames' }
  | { target: 'content'; action: 'claimGames'; data?: { mobilePlatform?: 'android' | 'ios'; shouldClaim?: boolean } }
  | { target: 'content'; action: 'spinWheel' }
  | { target: 'content'; action: 'revealGiftKey'; data: { password: string | null } }
  | { target: 'content'; action: 'activateSteamKey'; data: { title: string } };
