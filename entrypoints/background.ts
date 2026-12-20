import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import {
  appendActivity,
  MISSING_EPIC_BUTTON_MARKER,
  recordRuntimeError,
  recordStageFailure,
  recordStageOk,
} from '@/src/core/diagnostics.ts';
import { ScheduleMode, StoreId, type RuntimeMessage } from '@/src/core/models.ts';
import {
  ALARM_CHECK,
  ALARM_FIRST_RUN,
  ALARM_OFFLINE_RETRY,
  configureRecurringAlarm,
  FIRST_RUN_BUSY_RETRY_MINUTES,
  FIRST_RUN_DELAY_MINUTES,
  isAutoClaimEnabled,
  isScheduledRunDue,
  isWaitingForFirstRun,
} from '@/src/core/scheduler.ts';
import {
  mutateStorage,
  readStorage,
  removeStorage,
  writeStorage,
} from '@/src/core/storage.ts';
import { ClaimOrchestrator, readGrantedGroups } from '@/src/orchestrator/claimEngine.ts';
import { epicProductKey } from '@/src/stores/epic/catalog.ts';
import { extractIndieGalaSlug } from '@/src/stores/indiegala/adapter.ts';
import {
  dropPendingCodeInBackground,
  savePendingCodeInBackground,
} from '@/src/stores/redeemers/handoff.ts';
import {
  executeSteamAgeCheckMainWorld,
  executeSteamFreeLicenseMainWorld,
  executeSteamRegisterKeyMainWorld,
  isSteamAgeGateUrl,
} from '@/src/stores/steam/actions.ts';
import {
  applySteamOwnership,
  enrichSteamGameTraits,
  fetchSteamOwnedAppIds,
} from '@/src/stores/steam/catalog.ts';

export default defineBackground(() => {
  const orchestrator = new ClaimOrchestrator();

  async function syncAlarms(): Promise<void> {
    const active = isAutoClaimEnabled(await readStorage('active', true));
    const mode = (await readStorage('claimFrequency', ScheduleMode.Daily)) ?? ScheduleMode.Daily;
    const hour = await readStorage('claimHour', null);

    if (!active) {
      await browser.alarms.clear(ALARM_CHECK);
      return;
    }
    await configureRecurringAlarm(mode, hour);

    // Restore lost first-run alarm (Firefox drops alarms across restarts)
    const firstClaimAt = await readStorage('firstClaimAt', null);
    const lastOpened = await readStorage('lastOpened', null);
    if (!lastOpened && typeof firstClaimAt === 'string') {
      const dueMs = Date.parse(firstClaimAt);
      if (!Number.isNaN(dueMs)) {
        const existing = await browser.alarms.get(ALARM_FIRST_RUN);
        if (!existing) {
          await browser.alarms.create(ALARM_FIRST_RUN, {
            when: Math.max(dueMs, Date.now() + 60_000),
          });
        }
      }
    }
  }

  async function checkScheduledIfDue(): Promise<void> {
    const active = isAutoClaimEnabled(await readStorage('active', true));
    if (!active) return;

    const firstClaimAt = await readStorage('firstClaimAt', null);
    const lastOpened = await readStorage('lastOpened', null);
    if (isWaitingForFirstRun(firstClaimAt, lastOpened)) return;

    const mode = (await readStorage('claimFrequency', ScheduleMode.Daily)) ?? ScheduleMode.Daily;
    const hour = await readStorage('claimHour', null);
    if (isScheduledRunDue(mode, hour, lastOpened)) {
      await orchestrator.runFullCheck({ scheduledStamp: true });
    }
  }

  browser.runtime.onInstalled.addListener((details) => {
    void (async () => {
      try {
        await orchestrator.syncRuntimeContentScripts();
        if (details.reason === 'install') {
          const due = new Date(Date.now() + FIRST_RUN_DELAY_MINUTES * 60_000);
          await writeStorage('firstClaimAt', due.toISOString());
          await writeStorage('badgeSeenCounter', 0);
          await browser.alarms.create(ALARM_FIRST_RUN, { when: due.getTime() });
          await syncAlarms();
          await appendActivity('Installed Free Games Claim; first automated run in 30 minutes');
          await orchestrator.listEpicAfterFreshInstall();
        } else if (details.reason === 'update') {
          const badgeSeen = await readStorage('badgeSeenCounter', null);
          if (badgeSeen === null) {
            await writeStorage('badgeSeenCounter', (await readStorage('counter', 0)) ?? 0);
          }
          await syncAlarms();
          await orchestrator.syncListedGamesIntoHistory();
          await appendActivity(`Updated Free Games Claim to v${browser.runtime.getManifest().version}`);
        }
      } catch (err) {
        await recordRuntimeError('onInstalled', err);
      }
    })();
  });

  browser.runtime.onStartup.addListener(() => {
    void (async () => {
      try {
        await orchestrator.clearStaleRunFlagOnStartup();
        await orchestrator.syncRuntimeContentScripts();
        await syncAlarms();
        await checkScheduledIfDue();
      } catch (err) {
        await recordRuntimeError('onStartup', err);
      }
    })();
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    void (async () => {
      try {
        if (alarm.name === ALARM_FIRST_RUN) {
          if (orchestrator.isRunning) {
            await browser.alarms.create(ALARM_FIRST_RUN, {
              delayInMinutes: FIRST_RUN_BUSY_RETRY_MINUTES,
            });
            return;
          }
          await removeStorage('firstClaimAt');
          await checkScheduledIfDue();
          return;
        }
        if (alarm.name === ALARM_CHECK || alarm.name === ALARM_OFFLINE_RETRY) {
          await checkScheduledIfDue();
        }
      } catch (err) {
        await recordRuntimeError('onAlarm', err);
      }
    })();
  });

  if (browser.permissions?.onAdded) {
    browser.permissions.onAdded.addListener(() => {
      void (async () => {
        await orchestrator.syncRuntimeContentScripts();
        await orchestrator.completePendingPermissionToggle();
        await orchestrator.refreshToolbarBadge();
      })();
    });
  }
  if (browser.permissions?.onRemoved) {
    browser.permissions.onRemoved.addListener(() => {
      void (async () => {
        await orchestrator.syncRuntimeContentScripts();
        await orchestrator.refreshToolbarBadge();
      })();
    });
  }

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if ('notifyNewGames' in changes) {
      void (async () => {
        if (changes.notifyNewGames.newValue === true && !orchestrator.isRunning) {
          const all = [
            ...((await readStorage('epicGames', [])) ?? []),
            ...((await readStorage('steamGames', [])) ?? []),
            ...((await readStorage('gogGames', [])) ?? []),
            ...((await readStorage('indieGalaGames', [])) ?? []),
            ...((await readStorage('primeGamingGames', [])) ?? []),
          ];
          await writeStorage(
            'notifiedGames',
            all.filter((g) => !g.future && !g.unavailable).map((g) => `${g.platform}|${g.link}|${g.title}`),
          );
        } else if (changes.notifyNewGames.newValue === false) {
          await removeStorage('notifiedGames');
        }
      })();
    }
    if (
      ('primeGamingCheck' in changes && changes.primeGamingCheck.newValue === true) ||
      ('steamCheck' in changes && changes.steamCheck.newValue === true) ||
      ('epicCheck' in changes && changes.epicCheck.newValue === true) ||
      ('gogCheck' in changes && changes.gogCheck.newValue === true) ||
      ('indieGalaCheck' in changes && changes.indieGalaCheck.newValue === true)
    ) {
      void orchestrator.recheckExternalSessions(true);
    }
  });

  browser.runtime.onMessage.addListener((rawMsg: unknown, sender) => {
    const msg = rawMsg as RuntimeMessage | undefined;
    if (!msg || msg.target !== 'background') return undefined;

    switch (msg.action) {
      case 'claim':
        void orchestrator.runFullCheck({ force: true, userStarted: true });
        return Promise.resolve(undefined);

      case 'checkOnly':
        void orchestrator.runFullCheck({ force: true, checkOnly: true, userStarted: true });
        return Promise.resolve(undefined);

      case 'retryEpicClaim':
        void orchestrator.runFullCheck({ force: true, epicOnly: true, userStarted: true });
        return Promise.resolve(undefined);

      case 'claimListedGame':
        orchestrator.enqueueUserCardPick(msg.data);
        return Promise.resolve(undefined);

      case 'updateActive':
      case 'updateFrequency':
        return syncAlarms();

      case 'recheckLogins':
        return orchestrator.recheckExternalSessions(msg.force === true);

      case 'closeTab':
        return orchestrator.closeClaimTab(sender.tab?.id, sender.tab?.active);

      case 'bringTabToFront':
        return (async () => {
          if (sender.tab?.id != null) {
            await browser.tabs.update(sender.tab.id, { active: true }).catch(() => undefined);
          }
          if (sender.tab?.windowId != null && browser.windows?.update) {
            await browser.windows
              .update(sender.tab.windowId, { drawAttention: true })
              .catch(() => undefined);
          }
        })();

      case 'showStalledCheckout':
        return orchestrator.handleStalledCheckout(sender.tab?.id, sender.tab?.windowId);

      case 'epicCheckoutStarted':
        orchestrator.noteEpicCheckoutStarted(sender.tab?.id);
        return Promise.resolve(undefined);

      case 'epicClaimed':
        return (async () => {
          const key = epicProductKey(msg.data.url);
          if (key) {
            await mutateStorage('epicClaimed', [], (keys) =>
              keys.includes(key) ? keys : [...keys, key],
            );
            await mutateStorage('epicGames', [], (games) =>
              games.map((g) => (epicProductKey(g.link) === key ? { ...g, claimed: true } : g)),
            );
          }
          await writeStorage('epicLoggedIn', true);
          await recordStageOk(StoreId.Epic, 'claim');
          await orchestrator.syncListedGamesIntoHistory();
          await orchestrator.refreshToolbarBadge();
        })();

      case 'epicClaimSignedOut':
        return (async () => {
          await writeStorage('epicLoggedIn', false);
          if (sender.tab?.url) {
            const key = epicProductKey(sender.tab.url);
            if (key) {
              await mutateStorage('epicClaimAttempts', {}, (attempts) =>
                Object.fromEntries(
                  Object.entries(attempts).filter(([url]) => epicProductKey(url) !== key),
                ),
              );
            }
          }
          await appendActivity('Epic Games signed out during claim; paused Epic tabs');
          await orchestrator.refreshToolbarBadge();
        })();

      case 'epicClaimUnavailable':
        return (async () => {
          const key = epicProductKey(msg.data.url);
          if (key) {
            await mutateStorage('epicUnavailable', [], (keys) =>
              keys.includes(key) ? keys : [...keys, key],
            );
            await mutateStorage('epicGames', [], (games) =>
              games.map((g) =>
                epicProductKey(g.link) === key && !g.claimed ? { ...g, unavailable: true } : g,
              ),
            );
          }
          await appendActivity(`Epic offer unavailable in region: ${msg.data.url}`);
        })();

      case 'epicClaimPriced':
        return appendActivity(`Epic offer no longer free on product page: ${msg.data.url}`);

      case 'epicClaimNoProductPage':
        return appendActivity(`Epic claim redirected to non-product page: ${msg.data.url}`);

      case 'epicClaimPageError':
        return appendActivity(`Epic product page showed temporary error gate: ${msg.data.url}`);

      case 'epicClaimError':
        return (async () => {
          const detail =
            msg.data.problem === 'changed' && msg.data.detail.includes('purchase area')
              ? `${MISSING_EPIC_BUTTON_MARKER}: ${msg.data.detail}`
              : msg.data.detail;
          await recordStageFailure(StoreId.Epic, 'claim', msg.data.problem, detail);
          await appendActivity(`Epic claim issue (${msg.data.problem}): ${msg.data.detail}`);
          await orchestrator.refreshToolbarBadge();
        })();

      case 'claimConfirmed':
        return orchestrator.recordConfirmedClaim({
          platform: msg.data.platform,
          title: msg.data.title,
          store: msg.data.store,
          senderUrl: sender.tab?.url ?? sender.url,
        });

      case 'claimFreeGames':
        return (async () => {
          const { platform, games, country } = msg.data;
          if (platform === StoreId.Steam) {
            const prev = (await readStorage('steamGames', [])) ?? [];
            const owned = await fetchSteamOwnedAppIds();
            const withOwned = applySteamOwnership(games, owned, prev);
            const granted = await readGrantedGroups();
            const enriched = await enrichSteamGameTraits(withOwned, prev, {
              needAi:
                (await readStorage('skipAiDisclosed', false)) === true &&
                granted.has('steamApi'),
              needRatings: (await readStorage('steamMinPositivePercent', null)) !== null,
              country: country ?? null,
            });
            await writeStorage('steamGames', enriched);
            if ((await readStorage('listOnly', false)) !== true) {
              await orchestrator.openClaimTabs(enriched.filter((g) => !g.claimed));
            }
            return;
          }

          const listKey =
            platform === StoreId.GOG
              ? 'gogGames'
              : platform === StoreId.IndieGala
                ? 'indieGalaGames'
                : 'primeGamingGames';
          await writeStorage(listKey, games);
          if ((await readStorage('listOnly', false)) !== true) {
            await orchestrator.openClaimTabs(games.filter((g) => !g.claimed));
          }
        })();

      case 'recordHealth':
        return (async () => {
          if (msg.data.ok) {
            await recordStageOk(msg.data.platform, msg.data.stage);
          } else if (msg.data.problem) {
            await recordStageFailure(
              msg.data.platform,
              msg.data.stage,
              msg.data.problem,
              msg.data.detail ?? msg.data.problem,
            );
          }
          await orchestrator.refreshToolbarBadge();
        })();

      case 'recordLogin':
        return (async () => {
          const loginKey =
            msg.data.platform === StoreId.Epic
              ? 'epicLoggedIn'
              : msg.data.platform === StoreId.Steam
                ? 'steamLoggedIn'
                : msg.data.platform === StoreId.GOG
                  ? 'gogLoggedIn'
                  : msg.data.platform === StoreId.IndieGala
                    ? 'indieGalaLoggedIn'
                    : 'primeGamingLoggedIn';
          await writeStorage(loginKey, msg.data.loggedIn);
          if (msg.data.platform === StoreId.Prime && msg.data.hasPrime !== undefined) {
            await writeStorage('primeGamingHasPrime', msg.data.hasPrime);
          }
          await orchestrator.refreshToolbarBadge();
        })();

      case 'pendingCode':
        return (async () => {
          if (msg.data.op === 'add') {
            await savePendingCodeInBackground(msg.data.entry);
          } else {
            await dropPendingCodeInBackground(msg.data.key);
          }
          await orchestrator.refreshToolbarBadge();
        })();

      case 'indieGalaClaimResult':
        return (async () => {
          const { slug, outcome } = msg.data;
          if (outcome === 'claimed' || outcome === 'already-claimed') {
            if (slug) {
              await mutateStorage('indieGalaClaimed', [], (s) =>
                s.includes(slug) ? s : [...s, slug],
              );
              await mutateStorage('indieGalaGames', [], (games) =>
                games.map((g) =>
                  extractIndieGalaSlug(g.link) === slug ? { ...g, claimed: true } : g,
                ),
              );
            }
            await writeStorage('indieGalaLoggedIn', true);
            await recordStageOk(StoreId.IndieGala, 'claim');
          } else if (outcome === 'signed-out') {
            await writeStorage('indieGalaLoggedIn', false);
            await writeStorage('indieGalaClaimAttempts', {});
            await orchestrator.refreshToolbarBadge();
          }
          await appendActivity(`IndieGala claim (${slug || 'freebie'}): ${outcome}`);
        })();

      case 'wheelSignedOut':
        return (async () => {
          await writeStorage('indieGalaLoggedIn', false);
          await writeStorage('indieGalaWheelLastCheck', null);
          await orchestrator.refreshToolbarBadge();
        })();

      case 'wheelSpun':
        return orchestrator.handleWheelSpun(msg.data.label);

      case 'giftKeysRead':
        return (async () => {
          const senderUrl = sender.tab?.url ?? sender.url ?? '';
          if (!senderUrl.startsWith('https://www.indiegala.com/gift-bundle/')) return;
          await orchestrator.handleGiftBundleKeys(msg.data.giftUrl, msg.data.keys);
        })();

      case 'steamPassAgeCheck':
        return (async () => {
          const tabId = sender.tab?.id;
          const url = sender.tab?.url ?? sender.url ?? '';
          if (tabId == null || !isSteamAgeGateUrl(url)) return 'no-form';
          const [res] = await browser.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            func: executeSteamAgeCheckMainWorld,
          });
          return res?.result ?? 'no-form';
        })();

      case 'steamAddFreeLicense':
        return (async () => {
          const tabId = sender.tab?.id;
          const url = sender.tab?.url ?? sender.url ?? '';
          const subId = msg.data?.subId;
          if (
            tabId == null ||
            !url.startsWith('https://store.steampowered.com/') ||
            !Number.isInteger(subId)
          ) {
            return 'no-form';
          }
          const [res] = await browser.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            func: executeSteamFreeLicenseMainWorld,
            args: [subId],
          });
          return res?.result ?? 'failed';
        })();

      case 'steamClaimNoFreeOffer':
        return appendActivity(`Steam page had no active -100% offer: ${sender.tab?.url ?? ''}`);

      case 'steamRegisterKey':
        return (async () => {
          const tabId = sender.tab?.id;
          const url = sender.tab?.url ?? sender.url ?? '';
          if (
            tabId == null ||
            !url.startsWith('https://store.steampowered.com/account/registerkey')
          ) {
            return false;
          }
          const [res] = await browser.scripting.executeScript({
            target: { tabId },
            world: 'MAIN',
            func: executeSteamRegisterKeyMainWorld,
          });
          return Boolean(res?.result);
        })();

      case 'steamKeyResult':
        return orchestrator.handleSteamKeyActivationOutcome(msg.data);
    }

    return undefined;
  });

  // Initial service-worker boot housekeeping
  void (async () => {
    try {
      await orchestrator.clearStaleRunFlagOnStartup();
      await orchestrator.syncRuntimeContentScripts();
      await orchestrator.refreshToolbarBadge();
    } catch (err) {
      await recordRuntimeError('boot', err);
    }
  })();
});
