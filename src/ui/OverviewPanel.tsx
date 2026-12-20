import {
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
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
  matchesSearchQuery,
  matchesStoreFilter,
  shortStoreLabel,
  storeAccentSlug,
  storesPresentInList,
  updateStoreChipSelection,
} from './format.ts';
import { isFullTabOrAndroid, openExtensionInTab } from './HeaderBar.tsx';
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
const GAMES_SEARCH_MIN = 6;
const IN_LIBRARY_LIMIT = 10;

export function ArtworkThumb({
  src,
  lazy = false,
  className = 'offer-thumb',
}: {
  src: string;
  lazy?: boolean;
  className?: string;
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
    className,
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
        const slug = storeAccentSlug(store);
        return (
          <button
            key={store}
            type="button"
            className={`store-chip store-${slug}${active ? ' is-active' : ''}`}
            aria-pressed={active}
            onClick={(e) => onChipClick(store, e)}
          >
            <span className={`store-dot dot-${slug}`} aria-hidden="true" />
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
      <div className="section-row-head">
        <h2 className="section-eyebrow is-amber">Manual Redeem ({pending.length})</h2>
      </div>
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
                  {entry.platform}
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
                className="mini-btn is-accent"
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

interface OfferCardProps {
  offer: GameOffer;
  isNew: boolean;
  canOpen: boolean;
  canClaim: boolean;
  skipBadge: string | null;
  isBusy: boolean;
}

function SpotlightOfferCard({
  offer,
  isNew,
  canOpen,
  canClaim,
  skipBadge,
  isBusy,
}: OfferCardProps) {
  const titleId = useId();
  const [started, setStarted] = useState(false);
  const summary = cleanOfferSummary(offer);
  const windowLabel = formatOfferWindow(offer);
  const endingSoon = isOfferEndingSoon(offer);
  const slug = storeAccentSlug(offer.platform);
  const statusNote =
    skipBadge ??
    (offer.unavailable && !offer.claimed ? 'Unavailable in your region' : null);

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
    <article className={`offer-card spotlight-card${offer.future ? ' is-upcoming' : ''}`}>
      <a
        className="spotlight-media-link"
        href={offer.link}
        target="_blank"
        rel="noopener noreferrer"
        tabIndex={-1}
        aria-hidden="true"
      >
        <ArtworkThumb key={offer.img} src={offer.img} className="spotlight-banner" />
        <div className="spotlight-scrim" />
        <div className="spotlight-badges-top">
          <span className={`overlay-pill store-pill store-${slug}`} translate="no">
            <span className={`store-dot dot-${slug}`} />
            {formatOfferRoute(offer)}
          </span>
          <div className="spotlight-badges-right">
            {isNew && <span className="overlay-pill is-new">New</span>}
            {endingSoon && <span className="overlay-pill is-ending is-ending-soon">Ending soon</span>}
          </div>
        </div>
      </a>

      <div className="spotlight-body">
        <div className="spotlight-copy">
          <a
            className="spotlight-title"
            id={titleId}
            href={offer.link}
            target="_blank"
            rel="noopener noreferrer"
            translate="no"
            dir="auto"
          >
            {offer.title}
          </a>
          {windowLabel && (
            <p className={`spotlight-meta-date${endingSoon ? ' is-ending-soon' : ''}`}>
              <VectorIcon name="clock" size={11} />
              <span>{windowLabel}</span>
            </p>
          )}
          {statusNote && (
            <p className={`offer-status-note${skipBadge ? ' is-amber' : ''}`}>
              {statusNote}
            </p>
          )}
          {summary && (
            <p className="spotlight-desc" dir="auto">
              {summary}
            </p>
          )}
        </div>
        {(canOpen || canClaim) && (
          <div className="spotlight-actions">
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
                className={`btn card-btn${skipBadge || offer.unavailable ? ' btn-ghost' : ' btn-accent'}`}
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
    </article>
  );
}

function OwnedOfferRow({ offer }: { offer: GameOffer }) {
  const slug = storeAccentSlug(offer.platform);
  const windowLabel = formatOfferWindow(offer);
  return (
    <a
      className="offer-card owned-row"
      href={offer.link}
      target="_blank"
      rel="noopener noreferrer"
    >
      <ArtworkThumb key={offer.img} src={offer.img} className="owned-thumb" />
      <div className="offer-details">
        <p className="owned-title" translate="no" dir="auto">
          {offer.title}
        </p>
        <p className="owned-meta">
          <span className={`store-dot dot-${slug}`} aria-hidden="true" />
          <span translate="no">{formatOfferRoute(offer)}</span>
          {windowLabel && <span className="owned-date">{windowLabel}</span>}
        </p>
      </div>
      <span className="owned-pill">
        <VectorIcon name="check" size={11} />
        {offer.platform === StoreId.Prime ? 'Claimed' : 'Owned'}
      </span>
    </a>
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
  const [query, setQuery] = useState('');
  const fullTab = isFullTabOrAndroid();
  const [showAllOwned, setShowAllOwned] = useState(
    () =>
      typeof location !== 'undefined' &&
      new URLSearchParams(location.search).get('owned') === 'all',
  );
  const lastCheckAt = useLiveStorageValue('lastCheckAt', null);
  const listOnly = useLiveStorageValue('listOnly', false) === true;
  const isClaiming = useLiveStorageValue('isClaiming', false) === true;
  const isCheckingOnly = useLiveStorageValue('isCheckingOnly', false) === true;
  const pickable = usePickableStores();

  function triggerCheckForNewGames() {
    void browser.runtime
      .sendMessage({ target: 'background', action: 'checkOnly' })
      .catch(() => undefined);
  }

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
  const showSearch = allListed.length >= GAMES_SEARCH_MIN;
  const chipStores = storesPresentInList(allListed);
  const isVisible = (g: GameOffer) =>
    matchesStoreFilter(g, chipStores, selectedStores) &&
    (!showSearch || matchesSearchQuery(g.title, query));

  const visibleCurrent = offers.filter(isVisible);
  const unclaimedCurrent = visibleCurrent.filter((g) => !g.claimed);
  const ownedCurrent = visibleCurrent.filter((g) => g.claimed === true);
  const displayedOwned = showAllOwned
    ? ownedCurrent
    : ownedCurrent.slice(0, IN_LIBRARY_LIMIT);
  const hasMoreOwned = ownedCurrent.length > IN_LIBRARY_LIMIT;
  const visibleUpcoming = upcoming.filter(isVisible);

  const totalUnclaimed = offers.filter((g) => !g.claimed && !g.unavailable).length;
  const totalOwned = offers.filter((g) => g.claimed === true).length;
  const lastCheckedLine = formatLastCheckedSummary(lastCheckAt, newTracker.count);
  const upcomingHeadingId = useId();
  const upcomingListId = useId();

  function onSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape' && query !== '') {
      e.preventDefault();
      e.stopPropagation();
      setQuery('');
    }
  }

  const renderSpotlight = (g: GameOffer) => {
    const skipMatch = evaluateSkipRules(g, skipPrefs);
    const canClaim = Boolean(!g.future && !g.claimed && pickable.has(g.platform));
    const canOpen = Boolean(listOnly && !g.future && !g.claimed);
    return (
      <SpotlightOfferCard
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
      <div className="overview-meta-bar">
        <div className="overview-meta-left">
          {lastCheckedLine && (
            <p className="status-timestamp" role="status">
              {lastCheckedLine}
            </p>
          )}
          {offers.length > 0 && (
            <div className="overview-stat-pills">
              {totalUnclaimed > 0 && (
                <span className="stat-mini-pill is-accent">{totalUnclaimed} open</span>
              )}
              {totalOwned > 0 && (
                <span className="stat-mini-pill">{totalOwned} owned</span>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          className={`btn-icon-only check-new-btn${isClaiming && (isCheckingOnly || listOnly) ? ' is-spinning' : ''}`}
          disabled={isClaiming}
          title={
            isClaiming && (isCheckingOnly || listOnly)
              ? 'Checking for new games...'
              : 'Check for new games'
          }
          aria-label={
            isClaiming && (isCheckingOnly || listOnly)
              ? 'Checking for new games...'
              : 'Check for new games'
          }
          onClick={triggerCheckForNewGames}
        >
          <VectorIcon name="refresh" size={13} />
        </button>
      </div>

      <PendingCodesSection />

      {offers.length === 0 && upcoming.length === 0 ? (
        <div className="empty-placeholder">
          <p>No free games listed yet.</p>
          <div className="empty-actions">
            <button
              type="button"
              className="btn btn-accent"
              disabled={isClaiming}
              onClick={() =>
                void browser.runtime.sendMessage({
                  target: 'background',
                  action: listOnly ? 'checkOnly' : 'claim',
                })
              }
            >
              {listOnly ? 'Check stores now' : 'Claim free games now'}
            </button>
            {!listOnly && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={isClaiming}
                onClick={triggerCheckForNewGames}
              >
                Check only
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {(showSearch || chipStores.length > 1) && (
            <div className="filter-toolbar">
              {showSearch && (
                <div className="search-wrap">
                  <VectorIcon name="search" size={13} className="search-icon" />
                  <input
                    type="search"
                    className="search-field has-icon"
                    placeholder="Search free games..."
                    aria-label="Search free games"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={onSearchKeyDown}
                  />
                </div>
              )}

              {chipStores.length > 1 && (
                <StoreFilterChips
                  platforms={chipStores}
                  selected={selectedStores}
                  onChange={setSelectedStores}
                  totals={countByStore(allListed)}
                />
              )}
            </div>
          )}

          {unclaimedCurrent.length === 0 &&
            ownedCurrent.length === 0 &&
            visibleUpcoming.length === 0 && (
              <p className="empty-placeholder">No games match the current filter.</p>
            )}

          {unclaimedCurrent.length > 0 && (
            <div className="spotlight-stack">{unclaimedCurrent.map(renderSpotlight)}</div>
          )}

          {ownedCurrent.length > 0 && (
            <section className="grouped-section" aria-label="In library">
              <div className="section-row-head">
                <h2 className="section-eyebrow">In Library ({ownedCurrent.length})</h2>
                {hasMoreOwned && (
                  <button
                    type="button"
                    className="inline-action-btn"
                    aria-expanded={fullTab ? showAllOwned : undefined}
                    onClick={() => {
                      if (fullTab) setShowAllOwned((prev) => !prev);
                      else openExtensionInTab({ owned: 'all' });
                    }}
                  >
                    {fullTab && showAllOwned ? `Show ${IN_LIBRARY_LIMIT}` : 'Show all'}
                  </button>
                )}
              </div>
              <div className="owned-stack">
                {displayedOwned.map((g) => (
                  <OwnedOfferRow
                    key={`${g.platform}|${g.store ?? ''}|${g.link}|${g.title}`}
                    offer={g}
                  />
                ))}
              </div>
            </section>
          )}

          {visibleUpcoming.length > 0 && (
            <section className="grouped-section" aria-labelledby={upcomingHeadingId}>
              <div className="section-row-head">
                <h2 id={upcomingHeadingId} className="section-eyebrow">
                  Coming Next ({visibleUpcoming.length})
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
                <div id={upcomingListId} className="spotlight-stack">
                  {visibleUpcoming.map(renderSpotlight)}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
