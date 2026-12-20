import { browser } from 'wxt/browser';
import {
  PopupTab,
  ScheduleMode,
  type ActivityEntry,
  type ClaimHistoryItem,
  type ClaimRunProgress,
  type GameOffer,
  type PendingCode,
  type SessionState,
  type SkipTagKey,
  type StoreStageHealth,
  type WheelPrizeRecord,
} from './models.ts';

export interface StorageSchema {
  active: boolean;
  listOnly: boolean;
  notifyNewGames: boolean;
  claimFrequency: ScheduleMode;
  claimHour: number | null;
  activeTab: PopupTab;
  showFutureGames: boolean;
  visiblePlatforms: string[];
  claimedVisiblePlatforms: string[];

  steamCheck: boolean;
  epicCheck: boolean;
  epicSalesCheck: boolean;
  epicAndroidCheck: boolean;
  epicIosCheck: boolean;
  gogCheck: boolean;
  indieGalaCheck: boolean;
  indieGalaWheelCheck: boolean;
  primeGamingCheck: boolean;
  primeGamingClaimAmazonGames: boolean;
  primeGamingClaimEpic: boolean;
  primeGamingClaimGog: boolean;
  primeGamingClaimWindows: boolean;
  primeGamingClaimLegacy: boolean;
  primeGamingLegacyEmail: string;
  primeGamingRegionalHost: string | null;
  primeGamingRegionCheckedAt: string | null;

  skipAiDisclosed: boolean;
  skipMature: boolean;
  steamMinPositivePercent: number | null;
  skipTags: SkipTagKey[];

  counter: number;
  badgeSeenCounter: number | null;
  isClaiming: boolean;
  isCheckingOnly: boolean;
  claimProgress: ClaimRunProgress | null;
  firstClaimAt: string | null;
  lastOpened: string | null;
  lastCheckAt: string | null;
  loginRecheckAt: string | null;

  epicGames: GameOffer[];
  futureGames: GameOffer[];
  steamGames: GameOffer[];
  gogGames: GameOffer[];
  indieGalaGames: GameOffer[];
  primeGamingGames: GameOffer[];

  epicClaimed: string[];
  epicUnavailable: string[];
  indieGalaClaimed: string[];
  indieGalaKnownGifts: string[] | null;
  indieGalaWheelLastCheck: string | null;
  indieGalaWheelLastPrize: WheelPrizeRecord | null;
  gogLastTabCheck: string | null;
  gogClaimAttempt: { title: string; at: string } | null;
  primeGamingLastCheck: string | null;

  epicClaimAttempts: Record<string, string>;
  steamClaimAttempts: Record<string, string>;
  indieGalaClaimAttempts: Record<string, string>;
  primeGamingClaimAttempts: Record<string, string>;

  steamLoggedIn: SessionState;
  epicLoggedIn: SessionState;
  gogLoggedIn: SessionState;
  indieGalaLoggedIn: SessionState;
  primeGamingLoggedIn: SessionState;
  primeGamingHasPrime: boolean | null;

  claimHistory: ClaimHistoryItem[];
  pendingRedemptions: PendingCode[];
  seenGames: string[] | null;
  notifiedGames: string[] | null;
  activityLog: ActivityEntry[];

  pendingAccessRequest: { toggle: string; requestedAt: number } | null;
  pendingNotificationsRequest: { requestedAt: number } | null;
  pendingMicrosoftRedeemCode: {
    code: string;
    title: string;
    redeemUrl: string;
    stashedAt: number;
  } | null;
  pendingLegacyRedeemSubmissions: Array<{
    code: string;
    title: string;
    redeemUrl: string;
    submittedAt: number;
  }>;

  [healthKey: `${string}Health`]: StoreStageHealth | undefined;
}

export const STORAGE_DEFAULTS: {
  [K in keyof StorageSchema]?: StorageSchema[K];
} = {
  active: true,
  listOnly: false,
  notifyNewGames: false,
  claimFrequency: ScheduleMode.Daily,
  claimHour: null,
  activeTab: PopupTab.Games,
  showFutureGames: true,
  steamCheck: true,
  epicCheck: true,
  epicSalesCheck: true,
  epicAndroidCheck: false,
  epicIosCheck: false,
  gogCheck: false,
  indieGalaCheck: false,
  indieGalaWheelCheck: true,
  primeGamingCheck: false,
  primeGamingClaimAmazonGames: true,
  primeGamingClaimEpic: false,
  primeGamingClaimGog: false,
  primeGamingClaimWindows: false,
  primeGamingClaimLegacy: false,
  primeGamingLegacyEmail: '',
  skipAiDisclosed: false,
  skipMature: false,
  steamMinPositivePercent: null,
  skipTags: [],
  counter: 0,
  isClaiming: false,
  isCheckingOnly: false,
  claimProgress: null,
  epicGames: [],
  futureGames: [],
  steamGames: [],
  gogGames: [],
  indieGalaGames: [],
  primeGamingGames: [],
  epicClaimed: [],
  epicUnavailable: [],
  indieGalaClaimed: [],
  epicClaimAttempts: {},
  steamClaimAttempts: {},
  indieGalaClaimAttempts: {},
  primeGamingClaimAttempts: {},
  claimHistory: [],
  pendingRedemptions: [],
  activityLog: [],
  pendingLegacyRedeemSubmissions: [],
};

const keyQueues = new Map<string, Promise<unknown>>();

export async function readStorage<K extends keyof StorageSchema & string>(
  key: K,
  fallback?: StorageSchema[K],
): Promise<StorageSchema[K]> {
  const raw = await browser.storage.local.get(key);
  if (key in raw && raw[key] !== undefined) {
    return raw[key] as StorageSchema[K];
  }
  return (fallback !== undefined ? fallback : STORAGE_DEFAULTS[key]) as StorageSchema[K];
}

export async function readAllStorage(): Promise<Record<string, unknown>> {
  return browser.storage.local.get(null);
}

export async function writeStorage<K extends keyof StorageSchema & string>(
  key: K,
  value: StorageSchema[K],
): Promise<void> {
  await browser.storage.local.set({ [key]: value });
}

export async function removeStorage(keys: string | string[]): Promise<void> {
  await browser.storage.local.remove(keys);
}

// Serializes read-modify-write per storage key so overlapping tab/worker updates never drop items.
export function mutateStorage<K extends keyof StorageSchema & string>(
  key: K,
  fallback: StorageSchema[K],
  updater: (current: StorageSchema[K]) => StorageSchema[K] | Promise<StorageSchema[K]>,
): Promise<StorageSchema[K]> {
  const prior = keyQueues.get(key) ?? Promise.resolve();
  const task = prior
    .catch(() => undefined)
    .then(async () => {
      const current = await readStorage(key, fallback);
      const next = await updater(current);
      await writeStorage(key, next);
      return next;
    });
  keyQueues.set(
    key,
    task.finally(() => {
      if (keyQueues.get(key) === task) {
        keyQueues.delete(key);
      }
    }),
  );
  return task;
}

export function subscribeStorage(
  key: string,
  listener: (nextValue: unknown, prevValue: unknown) => void,
): () => void {
  const handler = (
    changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
    areaName: string,
  ) => {
    if (areaName === 'local' && key in changes) {
      listener(changes[key].newValue, changes[key].oldValue);
    }
  };
  browser.storage.onChanged.addListener(handler);
  return () => browser.storage.onChanged.removeListener(handler);
}
