import {
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { browser } from 'wxt/browser';
import {
  latestStoreProblem,
  openGitHubIssueReport,
  stageHealthStorageKey,
} from '@/src/core/diagnostics.ts';
import {
  ScheduleMode,
  StoreId,
  type SessionState,
  type SkipTagKey,
} from '@/src/core/models.ts';
import {
  hostsForToggle,
  isLunaRegionalHost,
} from '@/src/core/permissions.ts';
import { removeStorage, writeStorage } from '@/src/core/storage.ts';
import { normalizeLegacyEmail } from '@/src/stores/redeemers/legacy.ts';
import {
  hasActiveSkipRules,
  STEAM_RATING_TIERS,
  STEAM_SKIP_TAGS,
} from '@/src/stores/steam/catalog.ts';
import { storeSignInUrl } from './AlertsBanner.tsx';
import {
  formatHealthBadgeLabel,
  formatHealthGuidance,
} from './format.ts';
import {
  useGrantedPermissions,
  useLiveStorageValue,
  useStoredSetting,
} from './hooks.ts';
import { VectorIcon } from './Icons.tsx';

const HOURS_24 = Array.from({ length: 24 }, (_, h) => h);
const EMPTY_TAGS: SkipTagKey[] = [];

function formatClockHour(hour: number): string {
  return new Date(2000, 0, 1, hour).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function InfoPopover({ text }: { text: string }) {
  const tipId = useId();
  const rootRef = useRef<HTMLSpanElement>(null);
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const visible = !dismissed && (pinned || hovered || focused);

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPinned(false);
        setDismissed(true);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [visible]);

  useEffect(() => {
    if (!pinned) return;
    const onPointer = (e: PointerEvent | globalThis.PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setPinned(false);
      }
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [pinned]);

  return (
    <span
      ref={rootRef}
      className={`info-popover${pinned ? ' is-open' : ''}${dismissed ? ' is-dismissed' : ''}`}
      onMouseEnter={() => {
        setDismissed(false);
        setHovered(true);
      }}
      onMouseLeave={() => {
        setHovered(false);
        if (!focused) setDismissed(false);
      }}
    >
      <button
        type="button"
        className="info-trigger-btn"
        aria-label={text}
        aria-expanded={visible}
        aria-controls={tipId}
        onFocus={() => {
          setDismissed(false);
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
          setPinned(false);
          setDismissed(false);
        }}
        onClick={() => {
          if (pinned) {
            setPinned(false);
            setDismissed(true);
          } else {
            setDismissed(false);
            setPinned(true);
          }
        }}
      >
        <VectorIcon name="info" size={12} />
      </button>
      <span
        id={tipId}
        role="tooltip"
        className="info-popover-bubble"
        aria-hidden={!visible}
      >
        {text}
      </span>
    </span>
  );
}

function StoreHealthBadge({ store }: { store: StoreId }) {
  const checkHealth = useLiveStorageValue(stageHealthStorageKey(store, 'check'), undefined);
  const claimHealth = useLiveStorageValue(stageHealthStorageKey(store, 'claim'), undefined);
  const isClaiming = useLiveStorageValue('isClaiming', false) === true;
  const listOnly = useLiveStorageValue('listOnly', false) === true;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressOnBackdrop = useRef(false);

  const issue = latestStoreProblem(checkHealth, claimHealth);
  if (!issue) return null;

  const retryable =
    !listOnly &&
    store === StoreId.Epic &&
    (issue.problem === 'captcha' ||
      issue.problem === 'action' ||
      issue.problem === 'unfinished');

  const close = () => dialogRef.current?.close();
  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressOnBackdrop.current = e.target === e.currentTarget;
  };
  const onBackdropClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressOnBackdrop.current && e.target === e.currentTarget) close();
  };

  return (
    <>
      <button
        type="button"
        className="health-pill-btn"
        aria-haspopup="dialog"
        onClick={() => dialogRef.current?.showModal()}
      >
        <VectorIcon name="warning" size={12} /> {formatHealthBadgeLabel(issue.problem)}
      </button>
      <dialog
        ref={dialogRef}
        className="health-modal"
        aria-labelledby={`health-modal-${store}`}
        onPointerDown={onPointerDown}
        onClick={onBackdropClick}
      >
        <div className="health-modal-content">
          <h2 id={`health-modal-${store}`} className="health-modal-title">
            {store}: {formatHealthBadgeLabel(issue.problem)}
          </h2>
          <p className="health-modal-guidance">
            {formatHealthGuidance(issue, store, listOnly)}
          </p>
          <p className="health-modal-diagnostic">
            {issue.detail} ({new Date(issue.at).toLocaleString()})
          </p>
          <div className="health-modal-actions">
            {retryable ? (
              <button
                type="button"
                className="btn btn-accent"
                disabled={isClaiming}
                onClick={() => {
                  void browser.runtime.sendMessage({
                    target: 'background',
                    action: 'retryEpicClaim',
                  });
                  close();
                }}
              >
                Try again
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-accent"
                onClick={() =>
                  void openGitHubIssueReport({ platform: store, problem: issue.problem })
                }
              >
                Report issue
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={close}>
              Close
            </button>
          </div>
          {retryable && (
            <p className="health-modal-foot">
              Still failing?{' '}
              <button
                type="button"
                className="inline-action-btn"
                onClick={() =>
                  void openGitHubIssueReport({ platform: store, problem: issue.problem })
                }
              >
                Report issue
              </button>
            </p>
          )}
        </div>
      </dialog>
    </>
  );
}

function StoreSessionBadge({
  store,
  state,
  regionalHost,
  noPrime,
}: {
  store: StoreId;
  state: SessionState;
  regionalHost?: string | null;
  noPrime?: boolean;
}) {
  if (state === true && noPrime) {
    return (
      <span
        className="session-tag is-warn"
        title="Signed in, but no active Prime membership was detected on this account."
      >
        No Prime
      </span>
    );
  }
  if (state === true) {
    return (
      <span className="session-tag is-ok" title="Signed in">
        <VectorIcon name="check" size={11} />
        <span>Logged in</span>
      </span>
    );
  }
  return (
    <a
      className={`session-tag ${state === false ? 'is-warn' : 'is-neutral'}`}
      href={storeSignInUrl(store, regionalHost)}
      target="_blank"
      rel="noopener noreferrer"
      title={state === false ? 'Signed out - click to sign in' : 'Click to sign in'}
    >
      Log in
    </a>
  );
}

export function ConfigPanel() {
  const [active, setActive] = useStoredSetting('active', true);
  const [listOnly, setListOnly] = useStoredSetting('listOnly', false);
  const [notifyFlag, setNotifyFlag] = useStoredSetting('notifyNewGames', false);
  const [frequency, setFrequency] = useStoredSetting('claimFrequency', ScheduleMode.Daily);
  const [claimHour, setClaimHour] = useStoredSetting('claimHour', null);

  const [steamCheck, setSteamCheck] = useStoredSetting('steamCheck', true);
  const [epicCheck, setEpicCheck] = useStoredSetting('epicCheck', true);
  const [epicSales, setEpicSales] = useStoredSetting('epicSalesCheck', true);
  const [epicAndroid, setEpicAndroid] = useStoredSetting('epicAndroidCheck', false);
  const [epicIos, setEpicIos] = useStoredSetting('epicIosCheck', false);

  const [gogCheck, setGogCheck] = useStoredSetting('gogCheck', false);
  const [igCheck, setIgCheck] = useStoredSetting('indieGalaCheck', false);
  const [igWheel, setIgWheel] = useStoredSetting('indieGalaWheelCheck', true);
  const lastWheelPrize = useLiveStorageValue('indieGalaWheelLastPrize', null);

  const [primeCheck, setPrimeCheck] = useStoredSetting('primeGamingCheck', false);
  const [primeAga, setPrimeAga] = useStoredSetting('primeGamingClaimAmazonGames', true);
  const [primeEpic, setPrimeEpic] = useStoredSetting('primeGamingClaimEpic', false);
  const [primeGog, setPrimeGog] = useStoredSetting('primeGamingClaimGog', false);
  const [primeWin, setPrimeWin] = useStoredSetting('primeGamingClaimWindows', false);
  const [primeLegacy, setPrimeLegacy] = useStoredSetting('primeGamingClaimLegacy', false);
  const [legacyEmail, setLegacyEmail] = useStoredSetting('primeGamingLegacyEmail', '');

  const [skipAi, setSkipAi] = useStoredSetting('skipAiDisclosed', false);
  const [skipMature, setSkipMature] = useStoredSetting('skipMature', false);
  const [minRating, setMinRating] = useStoredSetting('steamMinPositivePercent', null);
  const [skipTags, setSkipTags] = useStoredSetting('skipTags', EMPTY_TAGS);

  const steamLogin = useLiveStorageValue('steamLoggedIn', null);
  const epicLogin = useLiveStorageValue('epicLoggedIn', null);
  const gogLogin = useLiveStorageValue('gogLoggedIn', null);
  const igLogin = useLiveStorageValue('indieGalaLoggedIn', null);
  const primeLogin = useLiveStorageValue('primeGamingLoggedIn', null);
  const hasPrime = useLiveStorageValue('primeGamingHasPrime', null);
  const regionalHost = useLiveStorageValue('primeGamingRegionalHost', null);

  const perms = useGrantedPermissions();
  const [hasNotifPerm, setHasNotifPerm] = useState(false);
  const [notifDenied, setNotifDenied] = useState(false);
  const [checkingLogins, setCheckingLogins] = useState(false);

  useEffect(() => {
    const syncNotifPerm = () => {
      browser.permissions
        ?.contains({ permissions: ['notifications'] })
        .then(setHasNotifPerm)
        .catch(() => setHasNotifPerm(false));
    };
    syncNotifPerm();
    browser.permissions?.onAdded?.addListener(syncNotifPerm);
    browser.permissions?.onRemoved?.addListener(syncNotifPerm);
    return () => {
      browser.permissions?.onAdded?.removeListener(syncNotifPerm);
      browser.permissions?.onRemoved?.removeListener(syncNotifPerm);
    };
  }, []);

  async function onToggleActive(next: boolean) {
    setActive(next);
    await writeStorage('active', next);
    void browser.runtime.sendMessage({ target: 'background', action: 'updateActive' });
  }

  async function onChangeFrequency(next: ScheduleMode) {
    setFrequency(next);
    await writeStorage('claimFrequency', next);
    void browser.runtime.sendMessage({ target: 'background', action: 'updateFrequency' });
  }

  async function onChangeHour(next: number | null) {
    setClaimHour(next);
    await writeStorage('claimHour', next);
    void browser.runtime.sendMessage({ target: 'background', action: 'updateFrequency' });
  }

  async function onToggleNotifications(next: boolean) {
    setNotifDenied(false);
    if (!next) {
      setNotifyFlag(false);
      return;
    }
    if (hasNotifPerm) {
      setNotifyFlag(true);
      return;
    }
    const savePending = writeStorage('pendingNotificationsRequest', {
      requestedAt: Date.now(),
    }).catch(() => undefined);
    try {
      const ok = await browser.permissions.request({ permissions: ['notifications'] });
      await savePending;
      await removeStorage('pendingNotificationsRequest').catch(() => undefined);
      setHasNotifPerm(ok);
      if (ok) setNotifyFlag(true);
      else setNotifDenied(true);
    } catch {
      await savePending;
      await removeStorage('pendingNotificationsRequest').catch(() => undefined);
      setNotifDenied(true);
    }
  }

  const gogOn = perms.isEffective('gogCheck', gogCheck);
  const igOn = perms.isEffective('indieGalaCheck', igCheck);
  const igWheelOn = perms.isEffective('indieGalaWheelCheck', igWheel);
  const primeOn = perms.isEffective('primeGamingCheck', primeCheck);
  const epicSalesOn = perms.isEffective('epicSalesCheck', epicSales);
  const epicAndroidOn = perms.isEffective('epicAndroidCheck', epicAndroid);
  const epicIosOn = perms.isEffective('epicIosCheck', epicIos);

  const primeAgaOn = perms.isEffective('primeGamingClaimAmazonGames', primeAga);
  const primeEpicOn = perms.isEffective('primeGamingClaimEpic', primeEpic);
  const primeGogOn = perms.isEffective('primeGamingClaimGog', primeGog);
  const primeWinOn = perms.isEffective('primeGamingClaimWindows', primeWin);
  const primeLegacyOn = perms.isEffective('primeGamingClaimLegacy', primeLegacy);
  const noPrimeStoreSelected = !(
    primeAgaOn ||
    primeEpicOn ||
    primeGogOn ||
    primeWinOn ||
    primeLegacyOn
  );
  const legacyEmailInvalid =
    legacyEmail.trim() !== '' && normalizeLegacyEmail(legacyEmail) === null;

  const skipAiOn = perms.isEffective('skipAiDisclosed', skipAi);
  const anySkipActive = hasActiveSkipRules({
    aiDisclosed: skipAiOn,
    mature: skipMature,
    minPositivePercent: minRating,
    tags: skipTags ?? [],
  });

  const ungrantedRegional =
    primeOn && isLunaRegionalHost(regionalHost) && !perms.granted.has(regionalHost)
      ? regionalHost
      : null;

  return (
    <div className="panel-body settings-grid">
      <div className="settings-group settings-area-schedule">
        <p className="section-eyebrow settings-eyebrow">Schedule</p>
        <section className="settings-card" aria-label="Automation schedule">
        <div className="toggle-line">
          <label className="switch-control">
            <input
              type="checkbox"
              role="switch"
              className="pill-switch"
              checked={active}
              onChange={(e) => void onToggleActive(e.target.checked)}
            />
            <span>Auto-claim schedule</span>
          </label>
          {!active && <span className="paused-badge">Paused</span>}
        </div>

        <div className="toggle-line">
          <label className="switch-control">
            <input
              type="checkbox"
              role="switch"
              className="pill-switch"
              checked={listOnly}
              onChange={(e) => setListOnly(e.target.checked)}
            />
            <span>List only, don't auto-claim</span>
          </label>
        </div>

        <div className="toggle-line">
          <label className="switch-control">
            <input
              type="checkbox"
              role="switch"
              className="pill-switch"
              checked={notifyFlag && hasNotifPerm}
              onChange={(e) => void onToggleNotifications(e.target.checked)}
            />
            <span>Notify about new free games</span>
          </label>
          {notifDenied && (
            <p className="warn-note" role="alert">
              Browser notification permission was denied. Enable notifications in extension settings.
            </p>
          )}
        </div>

        <div className="schedule-controls">
          <label htmlFor="schedule-freq">Check</label>
          <select
            id="schedule-freq"
            value={frequency}
            onChange={(e) => void onChangeFrequency(e.target.value as ScheduleMode)}
          >
            <option value={ScheduleMode.Startup}>On browser start</option>
            <option value={ScheduleMode.Hourly}>Every hour</option>
            <option value={ScheduleMode.Every6Hours}>Every 6 hours</option>
            <option value={ScheduleMode.Every12Hours}>Every 12 hours</option>
            <option value={ScheduleMode.Daily}>Once a day</option>
          </select>

          {frequency === ScheduleMode.Daily && (
            <>
              <label htmlFor="schedule-hour">at</label>
              <select
                id="schedule-hour"
                value={claimHour ?? 'any'}
                onChange={(e) =>
                  void onChangeHour(e.target.value === 'any' ? null : Number(e.target.value))
                }
              >
                <option value="any">Any time</option>
                {HOURS_24.map((h) => (
                  <option key={h} value={h}>
                    {formatClockHour(h)}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      </section>
      </div>

      <div className="settings-group settings-area-stores">
        <div className="section-row-head settings-eyebrow">
          <p className="section-eyebrow">Stores</p>
          <button
            type="button"
            className="inline-action-btn refresh-logins-btn"
            disabled={checkingLogins}
            onClick={() => {
              setCheckingLogins(true);
              void browser.runtime
                .sendMessage({ target: 'background', action: 'recheckLogins', force: true })
                .catch(() => undefined)
                .finally(() => setCheckingLogins(false));
            }}
          >
            <VectorIcon name="refresh" size={11} />{' '}
            {checkingLogins ? 'Checking...' : 'Check logins'}
          </button>
        </div>
        <section className="settings-card" aria-label="Stores">
        {/* Steam */}
        <div className="store-block">
          <div className="store-row">
            <label className="check-control">
              <input
                type="checkbox"
                checked={steamCheck}
                onChange={(e) => setSteamCheck(e.target.checked)}
              />
              <span className="store-dot dot-steam" aria-hidden="true" />
              <span translate="no">Steam</span>
            </label>
            {steamCheck && (
              <div className="store-badges">
                <StoreHealthBadge store={StoreId.Steam} />
                <StoreSessionBadge store={StoreId.Steam} state={steamLogin} />
              </div>
            )}
          </div>
        </div>

        {/* Epic Games */}
        <div className="store-block">
          <div className="store-row">
            <label className="check-control">
              <input
                type="checkbox"
                checked={epicCheck}
                onChange={(e) => setEpicCheck(e.target.checked)}
              />
              <span className="store-dot dot-epic" aria-hidden="true" />
              <span translate="no">Epic Games</span>
            </label>
            {epicCheck && (
              <div className="store-badges">
                <StoreHealthBadge store={StoreId.Epic} />
                <StoreSessionBadge store={StoreId.Epic} state={epicLogin} />
              </div>
            )}
          </div>
          {epicCheck && (
            <div className="nested-options">
              <label className="check-control is-sub">
                <input
                  type="checkbox"
                  checked={epicSalesOn}
                  onChange={(e) =>
                    void perms.toggleWithPermission(
                      'epicSalesCheck',
                      e.target.checked,
                      setEpicSales,
                    )
                  }
                />
                <span>100%-off publisher sales</span>
              </label>
              <label className="check-control is-sub">
                <input
                  type="checkbox"
                  checked={epicAndroidOn}
                  onChange={(e) =>
                    void perms.toggleWithPermission(
                      'epicAndroidCheck',
                      e.target.checked,
                      setEpicAndroid,
                    )
                  }
                />
                <span>Android games</span>
              </label>
              <label className="check-control is-sub">
                <input
                  type="checkbox"
                  checked={epicIosOn}
                  onChange={(e) =>
                    void perms.toggleWithPermission(
                      'epicIosCheck',
                      e.target.checked,
                      setEpicIos,
                    )
                  }
                />
                <span>iOS games (EU only)</span>
              </label>
            </div>
          )}
        </div>

        {/* GOG */}
        <div className="store-block">
          <div className="store-row">
            <label className="check-control">
              <input
                type="checkbox"
                checked={gogOn}
                onChange={(e) =>
                  void perms.toggleWithPermission('gogCheck', e.target.checked, setGogCheck)
                }
              />
              <span className="store-dot dot-gog" aria-hidden="true" />
              <span translate="no">GOG</span>
            </label>
            {gogOn && (
              <div className="store-badges">
                <StoreHealthBadge store={StoreId.GOG} />
                <StoreSessionBadge store={StoreId.GOG} state={gogLogin} />
              </div>
            )}
          </div>
        </div>

        {/* IndieGala */}
        <div className="store-block">
          <div className="store-row">
            <label className="check-control">
              <input
                type="checkbox"
                checked={igOn}
                onChange={(e) =>
                  void perms.toggleWithPermission(
                    'indieGalaCheck',
                    e.target.checked,
                    (val) => {
                      setIgCheck(val);
                      if (val) setIgWheel(true);
                    },
                  )
                }
              />
              <span className="store-dot dot-indiegala" aria-hidden="true" />
              <span translate="no">IndieGala</span>
            </label>
            {igOn && (
              <div className="store-badges">
                <StoreHealthBadge store={StoreId.IndieGala} />
                <StoreSessionBadge store={StoreId.IndieGala} state={igLogin} />
              </div>
            )}
          </div>
          {igOn && (
            <div className="nested-options">
              <label className="check-control is-sub">
                <input
                  type="checkbox"
                  checked={igWheelOn}
                  onChange={(e) =>
                    void perms.toggleWithPermission(
                      'indieGalaWheelCheck',
                      e.target.checked,
                      setIgWheel,
                    )
                  }
                />
                <span>Daily Wheel of Fortune</span>
              </label>
              {lastWheelPrize && (
                <p className="muted-note">
                  Last prize: {lastWheelPrize.label} (
                  {new Date(lastWheelPrize.wonAt).toLocaleDateString()})
                </p>
              )}
            </div>
          )}
        </div>

        {/* Prime Gaming */}
        <div className="store-block">
          <div className="store-row">
            <label className="check-control">
              <input
                type="checkbox"
                checked={primeOn}
                onChange={(e) =>
                  void perms.toggleWithPermission(
                    'primeGamingCheck',
                    e.target.checked,
                    (val) => {
                      setPrimeCheck(val);
                      if (val) {
                        if (epicCheck) setPrimeEpic(true);
                        if (gogOn) setPrimeGog(true);
                      }
                    },
                  )
                }
              />
              <span className="store-dot dot-prime" aria-hidden="true" />
              <span translate="no">Prime Gaming</span>
            </label>
            {primeOn && (
              <div className="store-badges">
                <StoreHealthBadge store={StoreId.Prime} />
                <StoreSessionBadge
                  store={StoreId.Prime}
                  state={primeLogin}
                  regionalHost={regionalHost}
                  noPrime={hasPrime === false}
                />
              </div>
            )}
          </div>

          {ungrantedRegional && (
            <p className="warn-note nested-note">
              Amazon routes your region to {ungrantedRegional}.{' '}
              <button
                type="button"
                className="inline-action-btn"
                onClick={() => void perms.requestRegionalLuna(ungrantedRegional)}
              >
                Allow access
              </button>
            </p>
          )}

          {primeOn && (
            <div className="nested-options">
              <p className="muted-note">Claim offers for:</p>
              <div className="two-col-checks">
                <label className="check-control is-sub">
                  <input
                    type="checkbox"
                    checked={primeAgaOn}
                    onChange={(e) =>
                      void perms.toggleWithPermission(
                        'primeGamingClaimAmazonGames',
                        e.target.checked,
                        setPrimeAga,
                      )
                    }
                  />
                  <span translate="no">Amazon Games</span>
                </label>
                <label className="check-control is-sub">
                  <input
                    type="checkbox"
                    checked={primeEpicOn}
                    onChange={(e) =>
                      void perms.toggleWithPermission(
                        'primeGamingClaimEpic',
                        e.target.checked,
                        setPrimeEpic,
                      )
                    }
                  />
                  <span translate="no">Epic</span>
                </label>
                <label className="check-control is-sub">
                  <input
                    type="checkbox"
                    checked={primeGogOn}
                    onChange={(e) =>
                      void perms.toggleWithPermission(
                        'primeGamingClaimGog',
                        e.target.checked,
                        setPrimeGog,
                      )
                    }
                  />
                  <span translate="no">GOG</span>
                </label>
                <label className="check-control is-sub">
                  <input
                    type="checkbox"
                    checked={primeWinOn}
                    onChange={(e) =>
                      void perms.toggleWithPermission(
                        'primeGamingClaimWindows',
                        e.target.checked,
                        setPrimeWin,
                      )
                    }
                  />
                  <span translate="no">Microsoft Store</span>
                </label>
                <label className="check-control is-sub">
                  <input
                    type="checkbox"
                    checked={primeLegacyOn}
                    onChange={(e) =>
                      void perms.toggleWithPermission(
                        'primeGamingClaimLegacy',
                        e.target.checked,
                        setPrimeLegacy,
                      )
                    }
                  />
                  <span translate="no">Legacy Games</span>
                </label>
              </div>
              {noPrimeStoreSelected && (
                <p className="warn-note">Select at least one target store to claim Prime offers.</p>
              )}
              {primeLegacyOn && (
                <div className="legacy-email-box">
                  <span className="legacy-email-head">
                    <label htmlFor="legacy-email-input">Legacy Games email</label>
                    <InfoPopover text="Used only on promo.legacygames.com to deliver your redeemed game (newsletter is unchecked). Leave empty to finish manually." />
                  </span>
                  <input
                    id="legacy-email-input"
                    type="email"
                    placeholder="you@example.com"
                    value={legacyEmail}
                    aria-invalid={legacyEmailInvalid}
                    onChange={(e) => setLegacyEmail(e.target.value)}
                  />
                  {legacyEmailInvalid && (
                    <p className="warn-note">
                      Enter a valid email address, or leave blank to submit manually.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {perms.failedToggle && (
          <p className="warn-note" role="alert">
            Site permission denied for {hostsForToggle(perms.failedToggle).join(', ')}. Allow it in browser extension settings and try again.
          </p>
        )}
      </section>
      </div>

      <div className="settings-group settings-area-skip">
      <details className="settings-card skip-disclosure">
        <summary>
          <span>Skip games (Steam)</span>
          <span className={`skip-state-label${anySkipActive ? ' is-on' : ''}`}>
            {anySkipActive ? 'On' : 'Off'}
          </span>
        </summary>
        <div className="skip-disclosure-body">
          <label className="check-control is-sub">
            <input
              type="checkbox"
              checked={skipAiOn}
              onChange={(e) =>
                void perms.toggleWithPermission(
                  'skipAiDisclosed',
                  e.target.checked,
                  setSkipAi,
                )
              }
            />
            <span>Generative AI disclosure</span>
          </label>
          <label className="check-control is-sub">
            <input
              type="checkbox"
              checked={skipMature}
              onChange={(e) => setSkipMature(e.target.checked)}
            />
            <span>Mature content</span>
          </label>

          <div className="rating-row">
            <label htmlFor="min-steam-rating">Min. rating</label>
            <select
              id="min-steam-rating"
              value={minRating === null ? '' : String(minRating)}
              onChange={(e) =>
                setMinRating(e.target.value === '' ? null : Number(e.target.value))
              }
            >
              <option value="">Any review score</option>
              {STEAM_RATING_TIERS.map((tier) => (
                <option key={tier.threshold} value={tier.threshold}>
                  {tier.threshold}%+ ({tier.label})
                </option>
              ))}
            </select>
          </div>

          <fieldset className="tags-fieldset">
            <legend>Skip tags:</legend>
            <div className="two-col-checks">
              {STEAM_SKIP_TAGS.map((tag) => {
                const checked = (skipTags ?? []).includes(tag.key);
                return (
                  <label key={tag.key} className="check-control is-sub">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const cur = skipTags ?? [];
                        setSkipTags(
                          e.target.checked
                            ? [...cur, tag.key]
                            : cur.filter((k) => k !== tag.key),
                        );
                      }}
                    />
                    <span>{tag.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        </div>
      </details>
      </div>
    </div>
  );
}
