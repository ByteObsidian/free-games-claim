import { type MouseEvent, useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import {
  DISPLAY_STORE_ORDER,
  StoreId,
  type GameOffer,
  type PendingCode,
  type SkipPreferences,
  type SkipTagKey,
} from '@/src/core/models.ts';
import { optimizeCardArtUrl } from '@/src/stores/epic/catalog.ts';
import { pendingCodeKey, sendRemovePendingCode } from '@/src/stores/redeemers/handoff.ts';
import { evaluateSkipRules } from '@/src/stores/steam/catalog.ts';
import {
  cleanOfferSummary,
  countByStore,
  dropExpiredUpcoming,
  formatLastCheckedSummary,
  formatOfferRoute,
  formatOfferWindow,
  formatPendingCodeNote,
  formatSkipBadge,
  isOfferEndingSoon,
  matchesStoreFilter,
  shortStoreLabel,
  sortUnclaimedFirst,
  storesPresentInList,
  updateStoreChipSelection,
} from './format.ts';
import {
  useGrantedPermissions,
  useLiveStorageValue,
  usePickableStores,
  useStoredSetting,
} from './hooks.ts';
import { VectorIcon } from './Icons.tsx';

const FALLBACK_ART = '/icon/128.png';
const EMPTY_LIST: GameOffer[] = [];
const EMPTY_PENDING: PendingCode[] = [];
const EMPTY_TAGS: SkipTagKey[] = [];

export function ArtworkThumb({
  src,
  lazy = false,
}: {
  src: string;
  lazy?: boolean;
}) {
  const candidates =
    src && src !== FALLBACK_ART
      ? [...new Set([optimizeCardArtUrl(src), src]), FALLBACK_ART]
      : [FALLBACK_ART];
  const [idx, setIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  const activeSrc = candidates[Math.min(idx, candidates.length - 1)];
  const isFallback = activeSrc === FALLBACK_ART;

  useEffect(() => {
    if (ref.current?.complete && ref.current.naturalWidth > 0) {
      setLoaded(true);
    }
  }, [activeSrc]);

  const cls = [
    'offer-thumb',
    isFallback && 'is-fallback',
    !loaded && 'is-loading',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <img
      ref={ref}
      className={cls}
      src={activeSrc}
      alt=""
      decoding="async"
      loading={lazy ? 'lazy' : undefined}
      onLoad={() => setLoaded(true)}
      onError={() => {
        if (!isFallback) setIdx((n) => n + 1);
      }}
    />
  );
}

export function StoreFilterChips({
  platforms,
  selected,
  onChange,
  totals,
}: {
  platforms: readonly StoreId[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
  totals?: ReadonlyMap<StoreId, number>;
}) {
  function onChipClick(store: StoreId, e: MouseEvent<HTMLButtonElement>) {
    const solo = e.altKey || e.ctrlKey || e.metaKey;
    onChange(updateStoreChipSelection(platforms, selected, store, solo));
  }

  return (
    <div className="chip-row" role="group" aria-label="Filter by store">
      {platforms.map((store) => {
        const active = selected.includes(store);
        return (
          <button
            key={store}
            type="button"
            className={`store-chip${active ? ' is-active' : ''}`}
            aria-pressed={active}
            onClick={(e) => onChipClick(store, e)}
          >
            <span translate="no">{shortStoreLabel(store)}</span>
            {totals?.has(store) && (
              <span className="chip-badge-count">{totals.get(store)}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function PendingCodesSection() {
  const pending = useLiveStorageValue('pendingRedemptions', EMPTY_PENDING) ?? EMPTY_PENDING;
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  if (pending.length === 0) return null;

  async function copyKey(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      if (timerRef.current) clearTimeout(timerRef.current);
      setCopiedCode(code);
      timerRef.current = setTimeout(() => {
        setCopiedCode((prev) => (prev === code ? null : prev));
        timerRef.current = null;
      }, 1600);
    } catch {
      // Ignore clipboard failure
    }
  }

  return (
    <section className="pending-codes-box" aria-label="Codes needing manual redemption">
      <h2 className="section-caption is-amber">Manual redemption required</h2>
      {pending.map((entry) => {
        const key = pendingCodeKey(entry);
        const note = formatPendingCodeNote(entry);
        const isCopied = Boolean(entry.code && copiedCode === entry.code);

        return (
          <div className="pending-code-card" key={key}>
            <div className="pending-code-meta">
              <p className="pending-code-title">
                <span className="pending-code-name" translate="no" dir="auto">
                  {entry.title}
                </span>
                <span className="pending-code-store" translate="no">
                  {' '}
                  ({entry.platform})
                </span>
              </p>
              {entry.code ? (
                <code className="pending-code-token" dir="ltr">
                  {entry.code}
                </code>
              ) : (
                <p className="muted-note">Key available on the store page.</p>
              )}
              {note && <p className="muted-note">{note}</p>}
            </div>
            <div className="pending-code-actions">
              {entry.code && (
                <button
                  type="button"
                  className={`mini-btn${isCopied ? ' is-copied' : ''}`}
                  aria-live="polite"
                  onClick={() => void copyKey(entry.code)}
                >
                  {isCopied ? 'Copied' : 'Copy'}
                </button>
              )}
              <a
                className="mini-btn"
                href={entry.redeemUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {entry.code
                  ? entry.platform === 'Steam'
                    ? 'Activate'
                    : 'Redeem'
                  : 'Open'}
              </a>
              <button
                type="button"
                className="mini-btn is-icon"
                aria-label="Dismiss code"
                onClick={() => void sendRemovePendingCode(key)}
              >
                <VectorIcon name="close" size={12} />
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}

function OfferRowCard({
  offer,
  isNew,
  canOpen,
  canClaim,
  skipBadge,
  isBusy,
}: {
  offer: GameOffer;
  isNew: boolean;
  canOpen: boolean;
  canClaim: boolean;
  skipBadge: string | null;
  isBusy: boolean;
}) {
  const titleId = useId();
  const [started, setStarted] = useState(false);
  const summary = cleanOfferSummary(offer);
  const windowLabel = formatOfferWindow(offer);
  const endingSoon = isOfferEndingSoon(offer);
  const statusNote =
    skipBadge ??
    (offer.unavailable && !offer.claimed ? 'Not available in your region' : null);
  const showSide = Boolean(offer.claimed || canOpen || canClaim);

  function triggerSingleClaim() {
    setStarted(true);
    browser.runtime
      .sendMessage({
        target: 'background',
        action: 'claimListedGame',
        data: { platform: offer.platform, link: offer.link },
      })
      .catch(() => setStarted(false));
  }

  return (
    <div
      className={`offer-card${offer.claimed ? ' is-claimed' : ''}${offer.future ? ' is-upcoming' : ''}`}
    >
      <a
        className="offer-main-link"
        href={offer.link}
        target="_blank"
        rel="noopener noreferrer"
      >
        <ArtworkThumb key={offer.img} src={offer.img} />
        <div className="offer-details">
          <p className="offer-title" id={titleId}>
            <span translate="no" dir="auto">
              {offer.title}
            </span>
            {isNew && <span className="new-inline-tag"> New</span>}
          </p>
          <p className="offer-submeta">
            <span className="offer-store-tag" translate="no">
              {formatOfferRoute(offer)}
            </span>
            {windowLabel && (
              <span className={endingSoon ? 'is-ending-soon' : undefined}>
                {windowLabel}
              </span>
            )}
          </p>
          {statusNote && (
            <p className={`offer-status-note${skipBadge ? ' is-amber' : ''}`}>
              {statusNote}
            </p>
          )}
          {summary && (
            <p className="offer-summary" dir="auto">
              {summary}
            </p>
          )}
        </div>
      </a>
      {showSide && (
        <div className="offer-actions-col">
          {offer.claimed && (
            <span className="owned-badge">
              {offer.platform === StoreId.Prime ? 'Claimed' : 'In library'}
            </span>
          )}
          {canOpen && (
            <a
              className="btn btn-ghost card-btn"
              href={offer.link}
              target="_blank"
              rel="noopener noreferrer"
              aria-describedby={titleId}
            >
              Open
            </a>
          )}
          {canClaim && (
            <button
              type="button"
              className="btn btn-ghost card-btn"
              disabled={started || isBusy}
              aria-describedby={titleId}
              onClick={triggerSingleClaim}
            >
              {started ? 'Started' : 'Claim'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function OverviewPanel({
  offers,
  newTracker,
}: {
  offers: readonly GameOffer[];
  newTracker: { isNew: (g: GameOffer) => boolean; count: number };
}) {
  const rawUpcoming = useLiveStorageValue('futureGames', EMPTY_LIST) ?? EMPTY_LIST;
  const upcoming = dropExpiredUpcoming(rawUpcoming);
  const [showUpcoming, setShowUpcoming] = useStoredSetting('showFutureGames', true);
  const [selectedStores, setSelectedStores] = useStoredSetting(
    'visiblePlatforms',
    [...DISPLAY_STORE_ORDER],
  );
  const lastCheckAt = useLiveStorageValue('lastCheckAt', null);
  const listOnly = useLiveStorageValue('listOnly', false) === true;
  const isClaiming = useLiveStorageValue('isClaiming', false) === true;
  const pickable = usePickableStores();

  const skipAiFlag = useLiveStorageValue('skipAiDisclosed', false) === true;
  const skipMature = useLiveStorageValue('skipMature', false) === true;
  const minRating = useLiveStorageValue('steamMinPositivePercent', null);
  const skipTags = useLiveStorageValue('skipTags', EMPTY_TAGS) ?? EMPTY_TAGS;
  const { isEffective } = useGrantedPermissions();

  const skipPrefs: SkipPreferences = {
    aiDisclosed: isEffective('skipAiDisclosed', skipAiFlag),
    mature: skipMature,
    minPositivePercent: typeof minRating === 'number' ? minRating : null,
    tags: skipTags,
  };

  const allListed = [...offers, ...upcoming];
  const chipStores = storesPresentInList(allListed);
  const isVisible = (g: GameOffer) => matchesStoreFilter(g, chipStores, selectedStores);
  const visibleCurrent = sortUnclaimedFirst(offers.filter(isVisible));
  const visibleUpcoming = upcoming.filter(isVisible);

  const lastCheckedLine = formatLastCheckedSummary(lastCheckAt, newTracker.count);
  const upcomingHeadingId = useId();
  const upcomingListId = useId();

  const renderOffer = (g: GameOffer) => {
    const skipMatch = evaluateSkipRules(g, skipPrefs);
    const canClaim = Boolean(!g.future && !g.claimed && pickable.has(g.platform));
    const canOpen = Boolean(listOnly && !g.future && !g.claimed);
    return (
      <OfferRowCard
        key={`${g.platform}|${g.store ?? ''}|${g.link}|${g.title}`}
        offer={g}
        isNew={newTracker.isNew(g)}
        canOpen={canOpen}
        canClaim={canClaim}
        skipBadge={skipMatch ? formatSkipBadge(skipMatch) : null}
        isBusy={!listOnly && isClaiming}
      />
    );
  };

  return (
    <div className="panel-body">
      {lastCheckedLine && (
        <p className="status-timestamp" role="status">
          {lastCheckedLine}
        </p>
      )}
      <PendingCodesSection />

      {offers.length === 0 && upcoming.length === 0 ? (
        <div className="empty-placeholder">
          <p>No free games listed yet.</p>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={isClaiming}
            onClick={() =>
              void browser.runtime.sendMessage({ target: 'background', action: 'claim' })
            }
          >
            {listOnly ? 'Check stores now' : 'Claim free games now'}
          </button>
        </div>
      ) : (
        <>
          {chipStores.length > 1 && (
            <StoreFilterChips
              platforms={chipStores}
              selected={selectedStores}
              onChange={setSelectedStores}
              totals={countByStore(allListed)}
            />
          )}

          {visibleCurrent.length === 0 && visibleUpcoming.length === 0 && (
            <p className="empty-placeholder">No games match the selected store filter.</p>
          )}

          {visibleCurrent.length > 0 && (
            <div className="offers-stack">{visibleCurrent.map(renderOffer)}</div>
          )}

          {visibleUpcoming.length > 0 && (
            <section className="upcoming-block" aria-labelledby={upcomingHeadingId}>
              <div className="upcoming-header">
                <h2 id={upcomingHeadingId} className="section-caption">
                  Coming next ({visibleUpcoming.length})
                </h2>
                <button
                  type="button"
                  className="inline-action-btn"
                  aria-expanded={showUpcoming}
                  aria-controls={showUpcoming ? upcomingListId : undefined}
                  onClick={() => setShowUpcoming(!showUpcoming)}
                >
                  {showUpcoming ? 'Hide' : 'Show'}
                </button>
              </div>
              {showUpcoming && (
                <div id={upcomingListId} className="offers-stack">
                  {visibleUpcoming.map(renderOffer)}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
