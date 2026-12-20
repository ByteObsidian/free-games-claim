import { browser } from 'wxt/browser';
import {
  appendActivity,
  appendDailyActivity,
  computeBadgeVisual,
  latestStoreProblem,
  recordRuntimeError,
  recordStageFailure,
  recordStageOk,
  setToolbarBadge,
  stageHealthStorageKey,
} from '@/src/core/diagnostics.ts';
import { randomBetween, sleep } from '@/src/core/dom.ts';
import {
  NetworkFailureError,
  requestWithRetry,
  StoreAuthError,
  StoreMarkupError,
  StoreRefusedFailureError,
} from '@/src/core/http.ts';
import {
  DISPLAY_STORE_ORDER,
  StoreId,
  type ClaimHistoryItem,
  type GameOffer,
  type PrimeExternalStore,
  type RuntimeMessage,
  type SkipPreferences,
} from '@/src/core/models.ts';
import {
  ACCESS_GROUP_ORIGINS,
  ALL_ACCESS_GROUPS,
  hasAccessFor,
  isLunaRegionalHost,
  LUNA_REGIONAL_HOSTS,
  lunaRegionalHostOf,
  RUNTIME_SCRIPT_SPECS,
  runtimeScriptForUrl,
  type AccessGroup,
  type GatedToggleKey,
} from '@/src/core/permissions.ts';
import {
  ALARM_FIRST_RUN,
  ALARM_OFFLINE_RETRY,
  EPIC_CHECKOUT_PAUSE_MAX_MS,
  EPIC_CHECKOUT_PAUSE_MIN_MS,
  EPIC_TAB_TIMEOUT_MS,
  isDifferentCalendarDay,
  OFFLINE_RETRY_MINUTES,
  sleepWithKeepAlive,
  TAB_SPACING_MS,
  waitUntilTabCloses,
} from '@/src/core/scheduler.ts';
import {
  mutateStorage,
  readAllStorage,
  readStorage,
  removeStorage,
  writeStorage,
} from '@/src/core/storage.ts';
import {
  decorateEpicClaimStates,
  EPIC_FREE_HUB_URL,
  epicProductKey,
  epicRetryCooldownMs,
  fetchEpicCuratedFeed,
  loadEpicExtraSources,
  mergeEpicCatalog,
  probeEpicSession,
  withEpicLocaleParam,
} from '@/src/stores/epic/catalog.ts';
import {
  fetchGogGiveawayState,
  GOG_HOME_URL,
  probeGogSession,
} from '@/src/stores/gog/adapter.ts';
import {
  decorateIndieGalaClaimed,
  extractIndieGalaSlug,
  fetchIndieGalaCatalog,
  fetchIndieGalaLibraryGifts,
  INDIEGALA_FREEBIES_URL,
  INDIEGALA_LIBRARY_URL,
  INDIEGALA_WHEEL_URL,
  isSteamKeyWheelPrize,
} from '@/src/stores/indiegala/adapter.ts';
import {
  extractRegionalHostFromTabUrl,
  fetchPrimeGraphqlLookup,
  LUNA_DEFAULT_ORIGIN,
  PRIME_LEGACY_HOME_URL,
  probeLunaGeoRedirect,
  resolveActiveLunaOrigin,
  selectClaimablePrimeOffers,
} from '@/src/stores/prime/luna.ts';
import {
  dropPendingCodeInBackground,
  savePendingCodeInBackground,
} from '@/src/stores/redeemers/handoff.ts';
import {
  pendingReasonForSteamKeyOutcome,
  steamKeyRegisterUrl,
  type SteamKeyOutcome,
} from '@/src/stores/steam/actions.ts';
import {
  applySteamOwnership,
  enrichSteamGameTraits,
  evaluateSkipRules,
  fetchSteamOwnedAppIds,
  parseSteamSearchHtml,
  probeSteamSession,
  STEAM_FREE_SEARCH_URL,
} from '@/src/stores/steam/catalog.ts';

const CLAIM_HISTORY_LIMIT = 2000;
const NOTIFIED_GAMES_LIMIT = 300;
const STANDARD_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export async function readGrantedGroups(): Promise<Set<AccessGroup>> {
  const granted = new Set<AccessGroup>();
  await Promise.all(
    ALL_ACCESS_GROUPS.map(async (group) => {
      try {
        const ok = await browser.permissions.contains({
          origins: [...ACCESS_GROUP_ORIGINS[group]],
        });
        if (ok) granted.add(group);
      } catch {
        // Ignore undeclared MV3 group (epicStore is static in MV3)
        if (group === 'epicStore') {
          granted.add(group);
        }
      }
    }),
  );
  return granted;
}

export function normalizeClaimIdentityUrl(url: string): string | null {
  try {
    const { host, pathname } = new URL(url);
    const segments = pathname.toLowerCase().split('/').filter(Boolean);
    const hasLocale = segments.length > 1 && /^[a-z]{2}(-[a-z0-9]{2,4})?$/.test(segments[0]);
    const tail = hasLocale ? segments.slice(1) : segments;
    return `${host.toLowerCase()}/${tail.slice(0, 2).join('/')}`;
  } catch {
    return null;
  }
}

export function appendHistoryItem(
  existing: readonly ClaimHistoryItem[],
  item: ClaimHistoryItem,
): ClaimHistoryItem[] {
  const normTitle = item.title.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
  const key = `${item.platform}|${item.store ?? ''}|${normTitle}`;
  if (
    item.link &&
    existing.some(
      (e) =>
        e.link &&
        `${e.platform}|${e.store ?? ''}|${e.title.toLocaleLowerCase().replace(/\s+/g, ' ').trim()}` ===
          key,
    )
  ) {
    return [...existing];
  }
  return [item, ...existing].slice(0, CLAIM_HISTORY_LIMIT);
}

export class ClaimOrchestrator {
  public isRunning = false;
  private pickQueue: Promise<void> = Promise.resolve();
  private contentScriptSyncQueue: Promise<void> = Promise.resolve();
  private epicCheckoutStartedTabs = new Set<number>();
  private userInitiatedTabs = new Set<number>();
  private stalledReturnTabMap = new Map<number, number>();

  public syncRuntimeContentScripts(): Promise<void> {
    this.contentScriptSyncQueue = this.contentScriptSyncQueue
      .catch(() => undefined)
      .then(() => this.performContentScriptSync());
    return this.contentScriptSyncQueue;
  }

  private async performContentScriptSync(): Promise<void> {
    if (!browser.scripting?.registerContentScripts) return;
    const granted = await readGrantedGroups();
    const regionalMatches = LUNA_REGIONAL_HOSTS.filter((h) => granted.has(h)).map(
      (h) => `https://${h}/*`,
    );

    const desired = RUNTIME_SCRIPT_SPECS.filter((spec) => granted.has(spec.group)).map((spec) => ({
      id: spec.id,
      js: [...spec.js],
      matches: [
        ...spec.matches,
        ...(spec.includeRegionalLuna ? regionalMatches : []),
      ].sort(),
      runAt: 'document_idle' as const,
      allFrames: spec.allFrames,
      persistAcrossSessions: false,
    }));

    const existing = await browser.scripting.getRegisteredContentScripts();
    const desiredById = new Map(desired.map((d) => [d.id, d]));

    const toUnregister: string[] = [];
    const unchangedIds = new Set<string>();

    for (const reg of existing) {
      const target = desiredById.get(reg.id);
      if (!target) {
        toUnregister.push(reg.id);
        continue;
      }
      const sameMatches =
        JSON.stringify([...(reg.matches ?? [])].sort()) === JSON.stringify(target.matches);
      const sameJs = JSON.stringify(reg.js ?? []) === JSON.stringify(target.js);
      if (sameMatches && sameJs && Boolean(reg.allFrames) === target.allFrames) {
        unchangedIds.add(reg.id);
      } else {
        toUnregister.push(reg.id);
      }
    }

    if (toUnregister.length > 0) {
      await browser.scripting.unregisterContentScripts({ ids: toUnregister });
    }
    const toRegister = desired.filter((d) => !unchangedIds.has(d.id));
    if (toRegister.length > 0) {
      await browser.scripting.registerContentScripts(toRegister);
    }
  }

  public async clearStaleRunFlagOnStartup(): Promise<void> {
    if (this.isRunning) return;
    const wasClaiming = await readStorage('isClaiming', false);
    if (wasClaiming) {
      await writeStorage('isClaiming', false);
      await writeStorage('isCheckingOnly', false);
      await writeStorage('claimProgress', null);
      await appendActivity('Cleared unfinished run state after worker restart');
    }
  }

  public async endFirstRunGraceIfActive(now: Date = new Date()): Promise<void> {
    const firstClaimAt = await readStorage('firstClaimAt', null);
    if (!firstClaimAt) return;
    await removeStorage('firstClaimAt');
    await browser.alarms.clear(ALARM_FIRST_RUN);
    const lastOpened = await readStorage('lastOpened', null);
    if (!lastOpened) {
      await writeStorage('lastOpened', now.toISOString());
    }
  }

  public async listEpicAfterFreshInstall(): Promise<void> {
    try {
      const granted = await readGrantedGroups();
      const curated = await fetchEpicCuratedFeed();
      const extraResult = await loadEpicExtraSources({
        includeSales:
          (await readStorage('epicSalesCheck', true)) &&
          hasAccessFor('epicSalesCheck', granted),
        includeAndroid:
          (await readStorage('epicAndroidCheck', false)) &&
          hasAccessFor('epicAndroidCheck', granted),
        includeIos:
          (await readStorage('epicIosCheck', false)) &&
          hasAccessFor('epicIosCheck', granted),
      });
      const merged = mergeEpicCatalog(curated.current, extraResult.extras);
      await writeStorage('epicGames', merged);
      await writeStorage('futureGames', curated.upcoming);
      await writeStorage('lastCheckAt', new Date().toISOString());
    } catch (err) {
      await recordRuntimeError('install-listing', err);
    }
  }

  public async refreshToolbarBadge(): Promise<void> {
    const state = await readAllStorage();
    const granted = await readGrantedGroups();
    const listOnly = state.listOnly === true;
    const counter = typeof state.counter === 'number' ? state.counter : 0;
    const badgeSeenCounter =
      typeof state.badgeSeenCounter === 'number' ? state.badgeSeenCounter : null;

    const storeEnabled = (store: StoreId): boolean => {
      switch (store) {
        case StoreId.Steam:
          return state.steamCheck !== false;
        case StoreId.Epic:
          return state.epicCheck !== false;
        case StoreId.GOG:
          return state.gogCheck === true && hasAccessFor('gogCheck', granted);
        case StoreId.IndieGala:
          return state.indieGalaCheck === true && hasAccessFor('indieGalaCheck', granted);
        case StoreId.Prime:
          return state.primeGamingCheck === true && hasAccessFor('primeGamingCheck', granted);
      }
    };

    let needsAttention = false;
    for (const store of DISPLAY_STORE_ORDER) {
      if (!storeEnabled(store)) continue;
      const prefix =
        store === StoreId.Epic
          ? 'epic'
          : store === StoreId.Steam
            ? 'steam'
            : store === StoreId.GOG
              ? 'gog'
              : store === StoreId.IndieGala
                ? 'indieGala'
                : 'primeGaming';
      if (state[`${prefix}LoggedIn`] === false) {
        needsAttention = true;
        break;
      }
      const prob = latestStoreProblem(
        state[stageHealthStorageKey(store, 'check')] as never,
        state[stageHealthStorageKey(store, 'claim')] as never,
      );
      if (prob) {
        needsAttention = true;
        break;
      }
    }

    if (
      !needsAttention &&
      storeEnabled(StoreId.Prime) &&
      isLunaRegionalHost(state.primeGamingRegionalHost) &&
      !granted.has(state.primeGamingRegionalHost)
    ) {
      needsAttention = true;
    }

    const skipPrefs = await this.readEffectiveSkipPreferences(granted);
    let waitingCount = 0;
    if (listOnly) {
      const lists: Array<[StoreId, unknown]> = [
        [StoreId.Epic, state.epicGames],
        [StoreId.Steam, state.steamGames],
        [StoreId.GOG, state.gogGames],
        [StoreId.IndieGala, state.indieGalaGames],
        [StoreId.Prime, state.primeGamingGames],
      ];
      for (const [store, raw] of lists) {
        if (!storeEnabled(store) || !Array.isArray(raw)) continue;
        for (const g of raw as GameOffer[]) {
          if (!g.claimed && !g.unavailable && !g.future && !evaluateSkipRules(g, skipPrefs)) {
            waitingCount++;
          }
        }
      }
    }

    await setToolbarBadge(
      computeBadgeVisual({
        isRunning: this.isRunning,
        needsAttention,
        counter,
        badgeSeenCounter,
        listOnly,
        waitingCount,
      }),
    );
  }

  private async readEffectiveSkipPreferences(
    granted: ReadonlySet<AccessGroup>,
  ): Promise<SkipPreferences> {
    const aiFlag = await readStorage('skipAiDisclosed', false);
    const mature = await readStorage('skipMature', false);
    const minPositivePercent = await readStorage('steamMinPositivePercent', null);
    const tags = (await readStorage('skipTags', [])) ?? [];
    return {
      aiDisclosed: Boolean(aiFlag && hasAccessFor('skipAiDisclosed', granted)),
      mature: Boolean(mature),
      minPositivePercent:
        typeof minPositivePercent === 'number' ? minPositivePercent : null,
      tags: Array.isArray(tags) ? tags : [],
    };
  }

  public async runFullCheck(options: {
    force?: boolean;
    epicOnly?: boolean;
    checkOnly?: boolean;
    userStarted?: boolean;
    scheduledStamp?: boolean;
  } = {}): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    const {
      force = false,
      epicOnly = false,
      checkOnly = false,
      userStarted = false,
      scheduledStamp = false,
    } = options;

    await writeStorage('isClaiming', true);
    await writeStorage('isCheckingOnly', checkOnly);
    await writeStorage('claimProgress', null);
    await this.refreshToolbarBadge();
    await this.syncRuntimeContentScripts();

    let checkedCount = 0;
    let unreachableCount = 0;

    try {
      const granted = await readGrantedGroups();
      const initialListOnly = (await readStorage('listOnly', false)) === true;
      await appendActivity(
        `Starting ${checkOnly ? 'check for new games' : epicOnly ? 'Epic retry' : force ? 'manual' : 'scheduled'} run${initialListOnly && !checkOnly ? ' (list only)' : ''}`,
      );

      const shouldClaimNow = async () =>
        !checkOnly && (await readStorage('listOnly', false)) !== true;

      if ((await readStorage('epicCheck', true)) !== false) {
        checkedCount++;
        const ok = await this.processEpicStore({
          granted,
          force,
          userStarted,
          shouldClaimFn: shouldClaimNow,
        });
        if (!ok) unreachableCount++;
      }

      if (!epicOnly) {
        if ((await readStorage('steamCheck', true)) !== false) {
          checkedCount++;
          const ok = await this.processSteamStore({
            granted,
            force,
            userStarted,
            shouldClaimFn: shouldClaimNow,
          });
          if (!ok) unreachableCount++;
        }

        if (
          (await readStorage('gogCheck', false)) === true &&
          hasAccessFor('gogCheck', granted)
        ) {
          checkedCount++;
          const ok = await this.processGogStore({
            force,
            userStarted,
            shouldClaimFn: shouldClaimNow,
          });
          if (!ok) unreachableCount++;
        }

        if (
          (await readStorage('indieGalaCheck', false)) === true &&
          hasAccessFor('indieGalaCheck', granted)
        ) {
          checkedCount++;
          const ok = await this.processIndieGalaStore({
            granted,
            force,
            userStarted,
            shouldClaimFn: shouldClaimNow,
          });
          if (!ok) unreachableCount++;
        }

        if (
          (await readStorage('primeGamingCheck', false)) === true &&
          hasAccessFor('primeGamingCheck', granted)
        ) {
          checkedCount++;
          const ok = await this.processPrimeStore({
            granted,
            force,
            userStarted,
            shouldClaimFn: shouldClaimNow,
          });
          if (!ok) unreachableCount++;
        }
      }

      const now = new Date();
      if (checkedCount > 0 && unreachableCount < checkedCount) {
        await this.endFirstRunGraceIfActive(now);
        await writeStorage('lastCheckAt', now.toISOString());
        if (scheduledStamp) {
          await writeStorage('lastOpened', now.toISOString());
        }
      } else if (checkedCount > 0 && unreachableCount === checkedCount) {
        await browser.alarms.create(ALARM_OFFLINE_RETRY, {
          delayInMinutes: OFFLINE_RETRY_MINUTES,
        });
      }

      await this.syncListedGamesIntoHistory(now);
      await this.dispatchNewGameNotifications(granted);
    } catch (err) {
      await recordRuntimeError('runFullCheck', err);
    } finally {
      this.isRunning = false;
      await writeStorage('isClaiming', false);
      await writeStorage('isCheckingOnly', false);
      await writeStorage('claimProgress', null);
      await this.refreshToolbarBadge();
    }
  }

  private async processEpicStore(params: {
    granted: ReadonlySet<AccessGroup>;
    force: boolean;
    userStarted: boolean;
    shouldClaimFn: () => Promise<boolean>;
  }): Promise<boolean> {
    const { granted, force, userStarted, shouldClaimFn } = params;
    try {
      const curated = await fetchEpicCuratedFeed();
      const extraResult = await loadEpicExtraSources({
        includeSales:
          (await readStorage('epicSalesCheck', true)) !== false &&
          hasAccessFor('epicSalesCheck', granted),
        includeAndroid:
          (await readStorage('epicAndroidCheck', false)) === true &&
          hasAccessFor('epicAndroidCheck', granted),
        includeIos:
          (await readStorage('epicIosCheck', false)) === true &&
          hasAccessFor('epicIosCheck', granted),
      });

      const mergedRaw = mergeEpicCatalog(curated.current, extraResult.extras);
      const listedKeys = new Set(
        mergedRaw.map((g) => epicProductKey(g.link)).filter((k): k is string => Boolean(k)),
      );

      let claimedKeys = new Set((await readStorage('epicClaimed', [])) ?? []);
      let unavailableKeys = new Set((await readStorage('epicUnavailable', [])) ?? []);

      if (extraResult.errors.length === 0) {
        claimedKeys = new Set([...claimedKeys].filter((k) => listedKeys.has(k)));
        unavailableKeys = new Set([...unavailableKeys].filter((k) => listedKeys.has(k)));
        await writeStorage('epicClaimed', [...claimedKeys]);
        await writeStorage('epicUnavailable', [...unavailableKeys]);
      }

      const decorated = decorateEpicClaimStates(mergedRaw, claimedKeys, unavailableKeys);
      await writeStorage('epicGames', decorated);
      await writeStorage('futureGames', curated.upcoming);

      if (extraResult.errors.length > 0) {
        const firstErr = extraResult.errors[0];
        await recordStageFailure(
          StoreId.Epic,
          'check',
          firstErr instanceof NetworkFailureError ? 'network' : 'changed',
          firstErr.message,
        );
      } else {
        await recordStageOk(StoreId.Epic, 'check');
      }

      if (await shouldClaimFn()) {
        const epicLoggedIn = await readStorage('epicLoggedIn', null);
        if (force || epicLoggedIn !== false) {
          const attempts = (await readStorage('epicClaimAttempts', {})) ?? {};
          const nowMs = Date.now();
          const toClaim = decorated.filter((g) => {
            if (g.claimed || g.unavailable || g.future) return false;
            if (g.link === EPIC_FREE_HUB_URL) return false;
            if (force) return true;
            const prevIso = attempts[g.link];
            if (!prevIso) return true;
            const prevMs = Date.parse(prevIso);
            return Number.isNaN(prevMs) || nowMs - prevMs >= epicRetryCooldownMs(g, prevMs);
          });

          await this.openClaimTabs(toClaim, {
            userStarted,
            shouldContinue: async () =>
              (await shouldClaimFn()) &&
              (force || (await readStorage('epicLoggedIn', null)) !== false),
            beforeOpen: async (game) => {
              const key = epicProductKey(game.link);
              if (key && (await this.isEpicProductTabAlreadyOpen(key))) {
                return false;
              }
              await mutateStorage('epicClaimAttempts', {}, (map) => ({
                ...map,
                [game.link]: new Date().toISOString(),
              }));
              return true;
            },
          });
        }
      }

      return true;
    } catch (err) {
      const isNet = err instanceof NetworkFailureError;
      await recordStageFailure(
        StoreId.Epic,
        'check',
        isNet ? 'network' : 'changed',
        err instanceof Error ? err.message : String(err),
      );
      return !isNet;
    }
  }

  private async processSteamStore(params: {
    granted: ReadonlySet<AccessGroup>;
    force: boolean;
    userStarted: boolean;
    shouldClaimFn: () => Promise<boolean>;
  }): Promise<boolean> {
    const { granted, force, userStarted, shouldClaimFn } = params;
    try {
      const res = await requestWithRetry(STEAM_FREE_SEARCH_URL, { credentials: 'include' });
      if (!res.ok) {
        if (res.status === 403) throw new StoreRefusedFailureError('Steam search answered 403');
        if (res.status >= 500 || res.status === 429 || res.status === 407) {
          throw new NetworkFailureError(`Steam search answered ${res.status}`);
        }
        throw new StoreMarkupError(`Steam search answered ${res.status}`);
      }

      const parsed = parseSteamSearchHtml(await res.text());
      if (parsed.loggedIn !== null) {
        await writeStorage('steamLoggedIn', parsed.loggedIn);
      }

      const prevGames = (await readStorage('steamGames', [])) ?? [];
      const ownedIds = await fetchSteamOwnedAppIds();
      const withOwned = applySteamOwnership(parsed.games, ownedIds, prevGames);
      const skipPrefs = await this.readEffectiveSkipPreferences(granted);
      const enriched = await enrichSteamGameTraits(withOwned, prevGames, {
        needAi: skipPrefs.aiDisclosed,
        needRatings: skipPrefs.minPositivePercent !== null,
        country: parsed.country,
      });

      await writeStorage('steamGames', enriched);
      await recordStageOk(StoreId.Steam, 'check');

      if (await shouldClaimFn()) {
        await this.claimSteamOffers(enriched, skipPrefs, { force, userStarted, shouldClaimFn });
      }
      return true;
    } catch (err) {
      const isRefused = err instanceof StoreRefusedFailureError;
      const isNet = err instanceof NetworkFailureError;
      await recordStageFailure(
        StoreId.Steam,
        'check',
        isNet ? 'network' : 'changed',
        err instanceof Error ? err.message : String(err),
      );
      if (isRefused || err instanceof StoreMarkupError) {
        await this.openActionTab(STEAM_FREE_SEARCH_URL, {
          target: 'content',
          action: 'getFreeGames',
        });
      }
      return !isNet;
    }
  }

  private async claimSteamOffers(
    games: readonly GameOffer[],
    skipPrefs: SkipPreferences,
    opts: {
      force: boolean;
      userStarted: boolean;
      shouldClaimFn: () => Promise<boolean>;
    },
  ): Promise<void> {
    if (!opts.force && (await readStorage('steamLoggedIn', null)) === false) return;
    const attempts = (await readStorage('steamClaimAttempts', {})) ?? {};
    const nowMs = Date.now();

    const skippedReasons: string[] = [];
    const eligible = games.filter((g) => {
      if (g.claimed || g.future) return false;
      const skip = evaluateSkipRules(g, skipPrefs);
      if (skip) {
        skippedReasons.push(skip.rule === 'tag' ? skip.tag : skip.rule);
        return false;
      }
      if (opts.force) return true;
      const prevIso = attempts[g.link];
      return !prevIso || nowMs - Date.parse(prevIso) >= STANDARD_COOLDOWN_MS;
    });

    if (skippedReasons.length > 0) {
      await appendDailyActivity(
        `Steam: ${skippedReasons.length} game(s) skipped by rules (${[...new Set(skippedReasons)].join(', ')})`,
      );
    }

    await this.openClaimTabs(eligible, {
      userStarted: opts.userStarted,
      shouldContinue: async () =>
        (await opts.shouldClaimFn()) &&
        (opts.force || (await readStorage('steamLoggedIn', null)) !== false),
      beforeOpen: async (game) => {
        await mutateStorage('steamClaimAttempts', {}, (map) => ({
          ...map,
          [game.link]: new Date().toISOString(),
        }));
        return true;
      },
    });
  }

  private async processGogStore(params: {
    force: boolean;
    userStarted: boolean;
    shouldClaimFn: () => Promise<boolean>;
  }): Promise<boolean> {
    const { force, userStarted, shouldClaimFn } = params;
    try {
      const state = await fetchGogGiveawayState();
      await writeStorage('gogLoggedIn', true);
      await writeStorage('gogGames', state.giveaway ? [state.giveaway] : []);
      await recordStageOk(StoreId.GOG, 'check');

      if (state.giveaway && !state.giveaway.claimed && (await shouldClaimFn())) {
        const prevAttempt = await readStorage('gogClaimAttempt', null);
        const now = new Date();
        if (
          force ||
          !prevAttempt ||
          prevAttempt.title !== state.giveaway.title ||
          isDifferentCalendarDay(prevAttempt.at, now)
        ) {
          await writeStorage('gogClaimAttempt', {
            title: state.giveaway.title,
            at: now.toISOString(),
          });
          await this.openClaimTabs([state.giveaway], { userStarted });
        }
      }
      return true;
    } catch (err) {
      if (err instanceof StoreAuthError) {
        await recordStageOk(StoreId.GOG, 'check');
        const loggedIn = await readStorage('gogLoggedIn', null);
        const lastTab = await readStorage('gogLastTabCheck', null);
        const now = new Date();
        if (force || (loggedIn !== false && isDifferentCalendarDay(lastTab, now))) {
          await writeStorage('gogLastTabCheck', now.toISOString());
          await this.openActionTab(GOG_HOME_URL, {
            target: 'content',
            action: 'getFreeGames',
          });
        }
        return true;
      }

      const isNet = err instanceof NetworkFailureError;
      await recordStageFailure(
        StoreId.GOG,
        'check',
        isNet ? 'network' : 'changed',
        err instanceof Error ? err.message : String(err),
      );
      return !isNet;
    }
  }

  private async processIndieGalaStore(params: {
    granted: ReadonlySet<AccessGroup>;
    force: boolean;
    userStarted: boolean;
    shouldClaimFn: () => Promise<boolean>;
  }): Promise<boolean> {
    const { granted, force, userStarted, shouldClaimFn } = params;
    try {
      const catalog = await fetchIndieGalaCatalog();
      if (catalog.loggedIn === true) {
        await writeStorage('indieGalaLoggedIn', true);
      }

      const listedSlugs = new Set(
        catalog.games.map((g) => extractIndieGalaSlug(g.link)).filter(Boolean),
      );
      const claimedSlugs = new Set(
        ((await readStorage('indieGalaClaimed', [])) ?? []).filter((s) => listedSlugs.has(s)),
      );
      await writeStorage('indieGalaClaimed', [...claimedSlugs]);

      const decorated = decorateIndieGalaClaimed(catalog.games, claimedSlugs);
      await writeStorage('indieGalaGames', decorated);
      await recordStageOk(StoreId.IndieGala, 'check');

      if (await shouldClaimFn()) {
        const loggedIn = await readStorage('indieGalaLoggedIn', null);
        if (force || loggedIn !== false) {
          const attempts = (await readStorage('indieGalaClaimAttempts', {})) ?? {};
          const nowMs = Date.now();
          const unclaimed = decorated.filter((g) => {
            if (g.claimed) return false;
            if (force) return true;
            const prevIso = attempts[g.link];
            return !prevIso || nowMs - Date.parse(prevIso) >= STANDARD_COOLDOWN_MS;
          });

          await this.openClaimTabs(unclaimed, {
            userStarted,
            shouldContinue: async () =>
              (await shouldClaimFn()) &&
              (force || (await readStorage('indieGalaLoggedIn', null)) !== false),
            beforeOpen: async (game) => {
              await mutateStorage('indieGalaClaimAttempts', {}, (map) => ({
                ...map,
                [game.link]: new Date().toISOString(),
              }));
              return true;
            },
          });

          const wheelOn =
            (await readStorage('indieGalaWheelCheck', true)) !== false &&
            hasAccessFor('indieGalaWheelCheck', granted);
          const wheelLast = await readStorage('indieGalaWheelLastCheck', null);
          const now = new Date();
          if (
            wheelOn &&
            (await shouldClaimFn()) &&
            (await readStorage('indieGalaLoggedIn', null)) !== false &&
            isDifferentCalendarDay(wheelLast, now)
          ) {
            await this.snapshotIndieGalaGifts();
            await writeStorage('indieGalaWheelLastCheck', now.toISOString());
            await this.openActionTab(INDIEGALA_WHEEL_URL, {
              target: 'content',
              action: 'spinWheel',
            });
          }
        }
      }
      return true;
    } catch (err) {
      const isRefused = err instanceof StoreRefusedFailureError;
      const isNet = err instanceof NetworkFailureError;
      await recordStageFailure(
        StoreId.IndieGala,
        'check',
        isNet ? 'network' : 'changed',
        err instanceof Error ? err.message : String(err),
      );
      if (isRefused) {
        await this.openActionTab(INDIEGALA_FREEBIES_URL, {
          target: 'content',
          action: 'getFreeGames',
        });
      }
      return !isNet;
    }
  }

  private async processPrimeStore(params: {
    granted: ReadonlySet<AccessGroup>;
    force: boolean;
    userStarted: boolean;
    shouldClaimFn: () => Promise<boolean>;
  }): Promise<boolean> {
    const { granted, force, userStarted, shouldClaimFn } = params;
    const storedRegional = await readStorage('primeGamingRegionalHost', null);
    const lunaOrigin = resolveActiveLunaOrigin(storedRegional, granted);

    try {
      const lookup = await fetchPrimeGraphqlLookup(lunaOrigin);
      await writeStorage(
        'primeGamingGames',
        lookup.candidates.map((c) => c.offer),
      );
      await recordStageOk(StoreId.Prime, 'check');

      if (lookup.status === 'signed-out') {
        await writeStorage('primeGamingLoggedIn', false);
        await writeStorage('primeGamingHasPrime', null);
        return true;
      }
      if (lookup.status === 'no-prime') {
        await writeStorage('primeGamingLoggedIn', true);
        await writeStorage('primeGamingHasPrime', false);
        return true;
      }

      await writeStorage('primeGamingLoggedIn', true);
      await writeStorage('primeGamingHasPrime', true);

      if (await shouldClaimFn()) {
        const enabledExternal = await this.readEnabledPrimeExternalStores();
        const claimable = selectClaimablePrimeOffers(
          lookup.candidates,
          enabledExternal,
          granted,
        );
        const attempts = (await readStorage('primeGamingClaimAttempts', {})) ?? {};
        const nowMs = Date.now();
        const due = claimable.filter((g) => {
          if (force) return true;
          const prevIso = attempts[g.link];
          return !prevIso || nowMs - Date.parse(prevIso) >= STANDARD_COOLDOWN_MS;
        });

        await this.openClaimTabs(due, {
          userStarted,
          shouldContinue: shouldClaimFn,
          beforeOpen: async (game) => {
            await mutateStorage('primeGamingClaimAttempts', {}, (map) => ({
              ...map,
              [game.link]: new Date().toISOString(),
            }));
            return true;
          },
        });
      }
      return true;
    } catch (err) {
      if (err instanceof NetworkFailureError) {
        const detectedHost = await this.detectMissingLunaRegionalHost(granted);
        if (detectedHost) {
          await writeStorage('primeGamingRegionalHost', detectedHost);
          await recordStageOk(StoreId.Prime, 'check');
          return true;
        }
      }

      const isNet = err instanceof NetworkFailureError;
      await recordStageFailure(
        StoreId.Prime,
        'check',
        isNet ? 'network' : 'changed',
        err instanceof Error ? err.message : String(err),
      );

      // Fallback claims-page tab on Thursdays/Fridays or if >=6 days since last check
      const lastPrime = await readStorage('primeGamingLastCheck', null);
      const now = new Date();
      const day = now.getDay();
      const daysSince = lastPrime
        ? (now.getTime() - Date.parse(lastPrime)) / 86_400_000
        : Infinity;
      if (force || day === 4 || day === 5 || daysSince >= 6) {
        await writeStorage('primeGamingLastCheck', now.toISOString());
        await this.openActionTab(PRIME_LEGACY_HOME_URL, {
          target: 'content',
          action: 'getFreeGames',
        });
      }
      return !isNet;
    }
  }

  private async readEnabledPrimeExternalStores(): Promise<Set<PrimeExternalStore>> {
    const enabled = new Set<PrimeExternalStore>();
    if ((await readStorage('primeGamingClaimAmazonGames', true)) !== false) {
      enabled.add('AmazonGames');
    }
    if ((await readStorage('primeGamingClaimEpic', false)) === true) enabled.add('Epic');
    if ((await readStorage('primeGamingClaimGog', false)) === true) enabled.add('GOG');
    if ((await readStorage('primeGamingClaimWindows', false)) === true) enabled.add('Windows');
    if ((await readStorage('primeGamingClaimLegacy', false)) === true) enabled.add('Legacy');
    return enabled;
  }

  private async detectMissingLunaRegionalHost(
    granted: ReadonlySet<AccessGroup>,
  ): Promise<string | null> {
    if (!(await probeLunaGeoRedirect())) return null;
    const stored = await readStorage('primeGamingRegionalHost', null);
    if (isLunaRegionalHost(stored) && !granted.has(stored)) {
      return stored;
    }

    const lastChecked = await readStorage('primeGamingRegionCheckedAt', null);
    if (lastChecked && Date.now() - Date.parse(lastChecked) < STANDARD_COOLDOWN_MS) {
      return null;
    }
    await writeStorage('primeGamingRegionCheckedAt', new Date().toISOString());

    let tabId: number | undefined;
    try {
      const tab = await browser.tabs.create({
        url: `${LUNA_DEFAULT_ORIGIN}/claims/home`,
        active: false,
      });
      tabId = tab.id;
      if (tabId == null) return null;
      await sleep(4_000);
      const updated = await browser.tabs.get(tabId);
      return extractRegionalHostFromTabUrl(updated.url);
    } catch {
      return null;
    } finally {
      if (tabId != null) {
        await browser.tabs.remove(tabId).catch(() => undefined);
      }
    }
  }

  private async isEpicProductTabAlreadyOpen(productKey: string): Promise<boolean> {
    try {
      const tabs = await browser.tabs.query({ url: 'https://store.epicgames.com/*' });
      return tabs.some((t) => t.url && epicProductKey(t.url) === productKey);
    } catch {
      return false;
    }
  }

  public async openClaimTabs(
    games: readonly GameOffer[],
    options: {
      pickedByUser?: boolean;
      userStarted?: boolean;
      shouldContinue?: () => Promise<boolean>;
      beforeOpen?: (game: GameOffer) => Promise<boolean>;
    } = {},
  ): Promise<void> {
    if (games.length === 0) return;
    const {
      pickedByUser = false,
      userStarted = false,
      shouldContinue,
      beforeOpen,
    } = options;

    if (!pickedByUser) {
      await this.pickQueue;
    }

    const trackProgress = !pickedByUser && games.length >= 2;

    for (let i = 0; i < games.length; i++) {
      if (!pickedByUser) {
        if ((await readStorage('listOnly', false)) === true) {
          await appendActivity('Stopped remaining claim tabs because list-only mode was enabled');
          break;
        }
        if (shouldContinue && !(await shouldContinue())) {
          break;
        }
      }

      const game = games[i];
      if (beforeOpen && !(await beforeOpen(game))) {
        continue;
      }

      if (trackProgress) {
        await writeStorage('claimProgress', { current: i + 1, total: games.length });
      }

      const targetUrl =
        game.platform === StoreId.Epic ? withEpicLocaleParam(game.link) : game.link;
      const tabId = await this.openActionTab(
        targetUrl,
        {
          target: 'content',
          action: 'claimGames',
          data: {
            ...(game.mobilePlatform ? { mobilePlatform: game.mobilePlatform } : {}),
            shouldClaim: true,
          },
        },
        pickedByUser || userStarted,
      );

      if (game.platform === StoreId.Epic && tabId !== null) {
        await waitUntilTabCloses(tabId, EPIC_TAB_TIMEOUT_MS);
        const clickedGet = this.epicCheckoutStartedTabs.delete(tabId);
        this.userInitiatedTabs.delete(tabId);
        this.stalledReturnTabMap.delete(tabId);

        const hasNextEpic =
          i + 1 < games.length && games[i + 1].platform === StoreId.Epic;
        if (hasNextEpic) {
          if (clickedGet) {
            await sleepWithKeepAlive(
              randomBetween(EPIC_CHECKOUT_PAUSE_MIN_MS, EPIC_CHECKOUT_PAUSE_MAX_MS),
            );
          } else {
            await sleepWithKeepAlive(TAB_SPACING_MS);
          }
        }
      } else if (i + 1 < games.length) {
        await sleepWithKeepAlive(TAB_SPACING_MS);
      }
    }

    if (trackProgress) {
      await writeStorage('claimProgress', null);
    }
  }

  public async openActionTab(
    url: string,
    message: RuntimeMessage,
    isUserStarted: boolean = false,
  ): Promise<number | null> {
    try {
      const tab = await browser.tabs.create({ url, active: false });
      const tabId = tab.id ?? null;
      if (tabId === null) return null;
      if (isUserStarted) {
        this.userInitiatedTabs.add(tabId);
      }

      await this.waitForTabComplete(tabId, 20_000);
      const delivered = await this.tryDeliverMessage(tabId, message, 3_000);
      if (!delivered) {
        // Handle client-side geo-redirect (e.g., Luna regional site)
        await sleep(1_500);
        await this.waitForTabComplete(tabId, 10_000);
        const currentTab = await browser.tabs.get(tabId).catch(() => null);
        if (currentTab?.url) {
          const regHost = lunaRegionalHostOf(currentTab.url);
          if (regHost) {
            await writeStorage('primeGamingRegionalHost', regHost);
          }
          const scriptFile = runtimeScriptForUrl(currentTab.url);
          if (scriptFile && browser.scripting?.executeScript) {
            await browser.scripting
              .executeScript({ target: { tabId }, files: [scriptFile] })
              .catch(() => undefined);
          }
        }
        await this.tryDeliverMessage(tabId, message, 3_000);
      }

      return tabId;
    } catch (err) {
      await recordRuntimeError('openActionTab', err);
      return null;
    }
  }

  private async waitForTabComplete(tabId: number, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const tab = await browser.tabs.get(tabId);
        if (tab.status === 'complete') return;
      } catch {
        return;
      }
      await sleep(300);
    }
  }

  private async tryDeliverMessage(
    tabId: number,
    message: RuntimeMessage,
    timeoutMs: number,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        await browser.tabs.sendMessage(tabId, message);
        return true;
      } catch {
        await sleep(350);
      }
    }
    return false;
  }

  public enqueueUserCardPick(data: { platform: StoreId; link: string }): void {
    this.pickQueue = this.pickQueue
      .catch(() => undefined)
      .then(() => this.executeUserCardPick(data));
  }

  private async executeUserCardPick(data: { platform: StoreId; link: string }): Promise<void> {
    if (data.platform === StoreId.Prime) return;
    const listOnly = (await readStorage('listOnly', false)) === true;
    if (!listOnly && this.isRunning) return;

    const granted = await readGrantedGroups();
    const listKey =
      data.platform === StoreId.Epic
        ? 'epicGames'
        : data.platform === StoreId.Steam
          ? 'steamGames'
          : data.platform === StoreId.GOG
            ? 'gogGames'
            : 'indieGalaGames';

    const storeEnabled =
      data.platform === StoreId.Epic
        ? (await readStorage('epicCheck', true)) !== false
        : data.platform === StoreId.Steam
          ? (await readStorage('steamCheck', true)) !== false
          : data.platform === StoreId.GOG
            ? (await readStorage('gogCheck', false)) === true && hasAccessFor('gogCheck', granted)
            : (await readStorage('indieGalaCheck', false)) === true &&
              hasAccessFor('indieGalaCheck', granted);
    if (!storeEnabled) return;

    const storedList = (await readStorage(listKey, [])) ?? [];
    const target = storedList.find((g) => g.link === data.link && !g.future && !g.claimed);
    if (!target) return;

    const nowIso = new Date().toISOString();
    if (data.platform === StoreId.Epic) {
      const key = epicProductKey(target.link);
      if (key && (await this.isEpicProductTabAlreadyOpen(key))) return;
      await mutateStorage('epicClaimAttempts', {}, (m) => ({ ...m, [target.link]: nowIso }));
    } else if (data.platform === StoreId.Steam) {
      await mutateStorage('steamClaimAttempts', {}, (m) => ({ ...m, [target.link]: nowIso }));
    } else if (data.platform === StoreId.IndieGala) {
      await mutateStorage('indieGalaClaimAttempts', {}, (m) => ({ ...m, [target.link]: nowIso }));
    } else if (data.platform === StoreId.GOG) {
      await writeStorage('gogClaimAttempt', { title: target.title, at: nowIso });
    }

    await this.openClaimTabs([target], { pickedByUser: true, userStarted: true });
  }

  public noteEpicCheckoutStarted(tabId: number | undefined): void {
    if (tabId != null) this.epicCheckoutStartedTabs.add(tabId);
  }

  public async handleStalledCheckout(
    tabId: number | undefined,
    windowId: number | undefined,
  ): Promise<void> {
    if (tabId == null) return;
    let mayForeground = this.userInitiatedTabs.has(tabId);
    if (!mayForeground && browser.windows?.getLastFocused) {
      try {
        const win = await browser.windows.getLastFocused();
        mayForeground = win.focused === false;
      } catch {
        mayForeground = false;
      }
    }
    if (!mayForeground) return;

    if (windowId != null) {
      const [activeTab] = await browser.tabs.query({ active: true, windowId });
      if (activeTab?.id != null && activeTab.id !== tabId) {
        this.stalledReturnTabMap.set(tabId, activeTab.id);
      }
    }
    await browser.tabs.update(tabId, { active: true }).catch(() => undefined);
  }

  public async closeClaimTab(
    tabId: number | undefined,
    isStillActive?: boolean,
  ): Promise<void> {
    if (tabId == null) return;
    const previousTabId = this.stalledReturnTabMap.get(tabId);
    this.stalledReturnTabMap.delete(tabId);
    this.userInitiatedTabs.delete(tabId);

    if (previousTabId != null && isStillActive) {
      await browser.tabs.update(previousTabId, { active: true }).catch(() => undefined);
    }
    await browser.tabs.remove(tabId).catch(() => undefined);
  }

  public async recordConfirmedClaim(params: {
    platform: StoreId;
    title?: string;
    store?: string;
    senderUrl?: string;
  }): Promise<boolean> {
    const { platform, title, store, senderUrl } = params;
    const listKey =
      platform === StoreId.Epic
        ? 'epicGames'
        : platform === StoreId.Steam
          ? 'steamGames'
          : platform === StoreId.GOG
            ? 'gogGames'
            : platform === StoreId.IndieGala
              ? 'indieGalaGames'
              : 'primeGamingGames';

    const list = (await readStorage(listKey, [])) ?? [];
    const wantedTitle = title?.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
    const senderId = senderUrl ? normalizeClaimIdentityUrl(senderUrl) : null;

    const matched =
      (wantedTitle
        ? list.find(
            (g) => g.title.toLocaleLowerCase().replace(/\s+/g, ' ').trim() === wantedTitle,
          )
        : undefined) ??
      (senderId
        ? list.find((g) => normalizeClaimIdentityUrl(g.link) === senderId)
        : undefined) ??
      null;

    const finalTitle = matched?.title ?? title?.trim();
    if (finalTitle) {
      const historyItem: ClaimHistoryItem = {
        title: finalTitle,
        platform,
        ...((store ?? matched?.store) ? { store: store ?? matched?.store } : {}),
        ...(matched?.link ? { link: matched.link } : {}),
        ...(matched?.img ? { img: matched.img } : {}),
        claimedAt: new Date().toISOString(),
      };
      await mutateStorage('claimHistory', [], (hist) => appendHistoryItem(hist, historyItem));
    }

    if (matched) {
      await mutateStorage(listKey, [], (items) =>
        items.map((g) => (g.link === matched.link ? { ...g, claimed: true } : g)),
      );
    }

    await mutateStorage('counter', 0, (n) => (typeof n === 'number' ? n : 0) + 1);
    await appendActivity(`Claim confirmed on ${platform}: ${finalTitle ?? senderUrl ?? 'game'}`);
    await this.refreshToolbarBadge();
    return true;
  }

  public async syncListedGamesIntoHistory(now: Date = new Date()): Promise<void> {
    const state = await readAllStorage();
    const allLists: GameOffer[] = [
      ...((state.epicGames as GameOffer[] | undefined) ?? []),
      ...((state.steamGames as GameOffer[] | undefined) ?? []),
      ...((state.gogGames as GameOffer[] | undefined) ?? []),
      ...((state.indieGalaGames as GameOffer[] | undefined) ?? []),
      ...((state.primeGamingGames as GameOffer[] | undefined) ?? []),
    ];
    const claimedOffers = allLists.filter((g) => g.claimed === true);
    if (claimedOffers.length === 0) return;

    await mutateStorage('claimHistory', [], (hist) => {
      let next = [...hist];
      for (const g of claimedOffers) {
        next = appendHistoryItem(next, {
          title: g.title,
          platform: g.platform,
          ...(g.store ? { store: g.store } : {}),
          link: g.link,
          img: g.img,
          claimedAt: now.toISOString(),
        });
      }
      return next;
    });
  }

  private async probeOpenEpicTabs(): Promise<boolean | null> {
    if (!browser.tabs?.query || !browser.scripting?.executeScript) return null;
    try {
      const tabs = await browser.tabs.query({
        url: ['https://store.epicgames.com/*', 'https://www.epicgames.com/store/*'],
      });
      for (const tab of tabs) {
        if (tab.id == null) continue;
        try {
          const results = await browser.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
              const nav = document.querySelector('egs-navigation');
              const attr = nav?.getAttribute('isloggedin');
              return attr === 'true' ? true : attr === 'false' ? false : null;
            },
          });
          const val = results?.[0]?.result;
          if (val === true || val === false) return val;
        } catch {
          // Tab may still be loading or discarded
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  public async recheckExternalSessions(force = false): Promise<void> {
    if (this.isRunning) return;
    const steamOn = (await readStorage('steamCheck', true)) !== false;
    const epicOn = (await readStorage('epicCheck', true)) !== false;
    const gogOn = (await readStorage('gogCheck', false)) === true;
    const igOn = (await readStorage('indieGalaCheck', false)) === true;
    const primeOn = (await readStorage('primeGamingCheck', false)) === true;

    const steamCur = await readStorage('steamLoggedIn', null);
    const epicCur = await readStorage('epicLoggedIn', null);
    const gogCur = await readStorage('gogLoggedIn', null);
    const igCur = await readStorage('indieGalaLoggedIn', null);
    const primeCur = await readStorage('primeGamingLoggedIn', null);

    const anyUnchecked =
      (steamOn && steamCur === null) ||
      (epicOn && epicCur === null) ||
      (gogOn && gogCur === null) ||
      (igOn && igCur === null) ||
      (primeOn && primeCur === null);

    const lastRecheck = await readStorage('loginRecheckAt', null);
    const cooldownMs = anyUnchecked ? 10_000 : 2 * 60_000;
    if (!force && lastRecheck && Date.now() - Date.parse(lastRecheck) < cooldownMs) return;
    await writeStorage('loginRecheckAt', new Date().toISOString());

    const granted = await readGrantedGroups();

    if (steamOn && (force || steamCur !== true)) {
      const steamState = await probeSteamSession().catch(() => null);
      if (steamState !== null) {
        await writeStorage('steamLoggedIn', steamState);
      }
    }

    if (epicOn && (force || epicCur !== true)) {
      const epicTabState = await this.probeOpenEpicTabs();
      if (epicTabState !== null) {
        await writeStorage('epicLoggedIn', epicTabState);
      } else {
        const epicApiState = await probeEpicSession().catch(() => null);
        if (epicApiState === true) {
          await writeStorage('epicLoggedIn', true);
        }
      }
    }

    if (gogOn && hasAccessFor('gogCheck', granted) && (force || gogCur !== true)) {
      const probe = await probeGogSession().catch(() => null);
      if (probe?.loggedIn === true) await writeStorage('gogLoggedIn', true);
    }

    if (igOn && hasAccessFor('indieGalaCheck', granted) && (force || igCur !== true)) {
      const cat = await fetchIndieGalaCatalog().catch(() => null);
      if (cat?.loggedIn === true) await writeStorage('indieGalaLoggedIn', true);
    }

    if (primeOn && hasAccessFor('primeGamingCheck', granted)) {
      const hasPrime = await readStorage('primeGamingHasPrime', null);
      if (force || primeCur !== true || hasPrime === false) {
        await this.recheckPrimeSessionOnly(granted);
      }
    }
  }

  public async recheckPrimeSessionOnly(granted?: ReadonlySet<AccessGroup>): Promise<void> {
    const groups = granted ?? (await readGrantedGroups());
    if (!hasAccessFor('primeGamingCheck', groups)) return;
    const storedRegional = await readStorage('primeGamingRegionalHost', null);
    const origin = resolveActiveLunaOrigin(storedRegional, groups);

    try {
      const res = await fetchPrimeGraphqlLookup(origin);
      if (res.status === 'ready') {
        await writeStorage('primeGamingLoggedIn', true);
        await writeStorage('primeGamingHasPrime', true);
      } else if (res.status === 'no-prime') {
        await writeStorage('primeGamingLoggedIn', true);
        await writeStorage('primeGamingHasPrime', false);
      }
    } catch (err) {
      if (err instanceof NetworkFailureError) {
        const host = await this.detectMissingLunaRegionalHost(groups);
        if (host) {
          await writeStorage('primeGamingRegionalHost', host);
          if (isLunaRegionalHost(host) && groups.has(host) && `https://${host}` !== origin) {
            const retryRes = await fetchPrimeGraphqlLookup(`https://${host}`).catch(() => null);
            if (retryRes?.status === 'ready') {
              await writeStorage('primeGamingLoggedIn', true);
              await writeStorage('primeGamingHasPrime', true);
            } else if (retryRes?.status === 'no-prime') {
              await writeStorage('primeGamingLoggedIn', true);
              await writeStorage('primeGamingHasPrime', false);
            }
          }
        }
      }
    }
  }

  private async snapshotIndieGalaGifts(): Promise<void> {
    const gifts = await fetchIndieGalaLibraryGifts();
    if (!gifts) return;
    await mutateStorage('indieGalaKnownGifts', null, (known) => {
      const set = new Set<string>(Array.isArray(known) ? known : []);
      for (const g of gifts) set.add(g.url);
      return [...set];
    });
  }

  public async handleWheelSpun(prizeLabel: string): Promise<void> {
    const expectSteamKey = isSteamKeyWheelPrize(prizeLabel);
    const maxAttempts = expectSteamKey ? 3 : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) await sleepWithKeepAlive(5_000);
      const gifts = await fetchIndieGalaLibraryGifts();
      if (!gifts) continue;

      const known = await readStorage('indieGalaKnownGifts', null);
      if (known === null) {
        await writeStorage(
          'indieGalaKnownGifts',
          gifts.map((g) => g.url),
        );
        return;
      }

      const knownSet = new Set(known);
      const newGifts = gifts.filter((g) => !knownSet.has(g.url));
      if (newGifts.length > 0) {
        await writeStorage('indieGalaKnownGifts', [
          ...knownSet,
          ...newGifts.map((g) => g.url),
        ]);
        for (const gift of newGifts) {
          await this.openActionTab(gift.url, {
            target: 'content',
            action: 'revealGiftKey',
            data: { password: gift.password },
          });
        }
        return;
      }
    }

    if (expectSteamKey) {
      await savePendingCodeInBackground({
        code: '',
        platform: 'IndieGala',
        title: prizeLabel,
        redeemUrl: INDIEGALA_LIBRARY_URL,
        addedAt: new Date().toISOString(),
        reason: 'gift_not_shown',
      });
      await this.refreshToolbarBadge();
    }
  }

  public async handleGiftBundleKeys(
    giftUrl: string,
    keys: ReadonlyArray<{ title: string; key: string | null; isSteam: boolean }>,
  ): Promise<void> {
    if (keys.length === 0) {
      await savePendingCodeInBackground({
        code: '',
        platform: 'IndieGala',
        title: 'IndieGala Wheel Gift',
        redeemUrl: giftUrl,
        addedAt: new Date().toISOString(),
        reason: 'gift_no_key',
      });
      return;
    }

    for (const item of keys) {
      if (!item.key) {
        await savePendingCodeInBackground({
          code: '',
          platform: 'IndieGala',
          title: item.title,
          redeemUrl: giftUrl,
          addedAt: new Date().toISOString(),
          reason: 'key_not_shown',
        });
        continue;
      }
      if (!item.isSteam) {
        await savePendingCodeInBackground({
          code: item.key,
          platform: 'IndieGala',
          title: item.title,
          redeemUrl: giftUrl,
          addedAt: new Date().toISOString(),
          reason: 'not_steam_key',
        });
        continue;
      }

      // Crash-safe pre-save before opening Steam registerkey tab
      await savePendingCodeInBackground({
        code: item.key,
        platform: 'Steam',
        title: item.title,
        redeemUrl: steamKeyRegisterUrl(item.key, false),
        addedAt: new Date().toISOString(),
        reason: 'steam_unfinished',
      });

      await this.openActionTab(steamKeyRegisterUrl(item.key, true), {
        target: 'content',
        action: 'activateSteamKey',
        data: { title: item.title },
      });
    }
  }

  public async handleSteamKeyActivationOutcome(data: {
    key: string;
    title: string;
    outcome: string;
    products?: string[];
  }): Promise<void> {
    const outcome = data.outcome as SteamKeyOutcome;
    const gameName = data.products?.[0] || data.title || 'Steam Game';

    if (outcome === 'activated') {
      await dropPendingCodeInBackground(data.key);
      await this.recordConfirmedClaim({
        platform: StoreId.IndieGala,
        title: gameName,
        store: 'Steam',
      });
      return;
    }

    if (outcome === 'owned') {
      await dropPendingCodeInBackground(data.key);
      await appendActivity(`IndieGala Steam key already owned: ${gameName}`);
      return;
    }

    if (data.key) {
      await savePendingCodeInBackground({
        code: data.key,
        platform: 'Steam',
        title: gameName,
        redeemUrl: steamKeyRegisterUrl(data.key, false),
        addedAt: new Date().toISOString(),
        reason: pendingReasonForSteamKeyOutcome(outcome),
      });
    }
  }

  private async dispatchNewGameNotifications(granted: ReadonlySet<AccessGroup>): Promise<void> {
    if ((await readStorage('notifyNewGames', false)) !== true) return;
    if (!browser.notifications?.create) return;
    const hasPerm = await browser.permissions
      .contains({ permissions: ['notifications'] })
      .catch(() => false);

    const state = await readAllStorage();
    const skipPrefs = await this.readEffectiveSkipPreferences(granted);
    const activeOffers: GameOffer[] = [];

    const candidates: Array<[StoreId, boolean, unknown]> = [
      [StoreId.Epic, state.epicCheck !== false, state.epicGames],
      [StoreId.Steam, state.steamCheck !== false, state.steamGames],
      [
        StoreId.GOG,
        state.gogCheck === true && hasAccessFor('gogCheck', granted),
        state.gogGames,
      ],
      [
        StoreId.IndieGala,
        state.indieGalaCheck === true && hasAccessFor('indieGalaCheck', granted),
        state.indieGalaGames,
      ],
      [
        StoreId.Prime,
        state.primeGamingCheck === true && hasAccessFor('primeGamingCheck', granted),
        state.primeGamingGames,
      ],
    ];

    for (const [, isOn, list] of candidates) {
      if (!isOn || !Array.isArray(list)) continue;
      for (const g of list as GameOffer[]) {
        if (!g.future && !g.unavailable && !evaluateSkipRules(g, skipPrefs)) {
          activeOffers.push(g);
        }
      }
    }

    const keyOf = (g: GameOffer) => `${g.platform}|${g.link}|${g.title}`;
    const storedNotified = await readStorage('notifiedGames', null);
    if (storedNotified === null) {
      await writeStorage(
        'notifiedGames',
        activeOffers.map(keyOf).slice(0, NOTIFIED_GAMES_LIMIT),
      );
      return;
    }

    const known = new Set(storedNotified);
    const unseen = activeOffers.filter((g) => !known.has(keyOf(g)));
    if (unseen.length === 0) return;

    if (hasPerm) {
      const title =
        unseen.length === 1 ? '1 new free game' : `${unseen.length} new free games`;
      const message = unseen
        .slice(0, 5)
        .map((g) => `${g.title} (${g.platform})`)
        .join('\n');
      await browser.notifications
        .create({
          type: 'basic',
          iconUrl: browser.runtime.getURL('/icon/128.png'),
          title,
          message,
        })
        .catch(() => undefined);
    }

    await writeStorage(
      'notifiedGames',
      [...unseen.map(keyOf), ...storedNotified].slice(0, NOTIFIED_GAMES_LIMIT),
    );
  }

  public async completePendingPermissionToggle(): Promise<void> {
    const pending = await readStorage('pendingAccessRequest', null);
    if (pending && Date.now() - pending.requestedAt <= 2 * 60_000) {
      await removeStorage('pendingAccessRequest');
      const granted = await readGrantedGroups();
      const toggle = pending.toggle as GatedToggleKey;
      if (toggle in {
        gogCheck: 1,
        indieGalaCheck: 1,
        indieGalaWheelCheck: 1,
        primeGamingCheck: 1,
        primeGamingClaimAmazonGames: 1,
        primeGamingClaimEpic: 1,
        primeGamingClaimGog: 1,
        primeGamingClaimWindows: 1,
        primeGamingClaimLegacy: 1,
        epicSalesCheck: 1,
        epicAndroidCheck: 1,
        epicIosCheck: 1,
        skipAiDisclosed: 1,
      } && hasAccessFor(toggle, granted)) {
        await writeStorage(toggle as never, true as never);
        if (toggle === 'indieGalaCheck') {
          await writeStorage('indieGalaWheelCheck', true);
          const cat = await fetchIndieGalaCatalog().catch(() => null);
          if (cat?.loggedIn === true) await writeStorage('indieGalaLoggedIn', true);
        } else if (toggle === 'gogCheck') {
          const probe = await probeGogSession().catch(() => null);
          if (probe?.loggedIn === true) await writeStorage('gogLoggedIn', true);
        } else if (toggle === 'primeGamingCheck') {
          if ((await readStorage('epicCheck', true)) !== false) {
            await writeStorage('primeGamingClaimEpic', true);
          }
          if (
            (await readStorage('gogCheck', false)) === true &&
            hasAccessFor('primeGamingClaimGog', granted)
          ) {
            await writeStorage('primeGamingClaimGog', true);
          }
          void this.recheckPrimeSessionOnly(granted);
        }
      }
    }

    const pendingNotif = await readStorage('pendingNotificationsRequest', null);
    if (pendingNotif && Date.now() - pendingNotif.requestedAt <= 2 * 60_000) {
      await removeStorage('pendingNotificationsRequest');
      const ok = await browser.permissions
        .contains({ permissions: ['notifications'] })
        .catch(() => false);
      if (ok) await writeStorage('notifyNewGames', true);
    }
  }
}
