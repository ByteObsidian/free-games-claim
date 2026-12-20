import { type KeyboardEvent, useState } from 'react';
import {
  DISPLAY_STORE_ORDER,
  type ClaimHistoryItem,
} from '@/src/core/models.ts';
import {
  buildHistoryCsv,
  countByStore,
  formatHistoryDay,
  formatOfferRoute,
  groupHistoryByMonth,
  matchesSearchQuery,
  matchesStoreFilter,
  storeAccentSlug,
  storesPresentInList,
} from './format.ts';
import { useLiveStorageValue, useStoredSetting } from './hooks.ts';
import { VectorIcon } from './Icons.tsx';
import { ArtworkThumb, StoreFilterChips } from './OverviewPanel.tsx';

const EMPTY_HISTORY: ClaimHistoryItem[] = [];
const SEARCH_SHOW_THRESHOLD = 8;

function downloadHistoryCsv(items: readonly ClaimHistoryItem[]) {
  const blob = new Blob(['\ufeff' + buildHistoryCsv(items)], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'claimed-games.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function HistoryPanel() {
  const history = useLiveStorageValue('claimHistory', EMPTY_HISTORY) ?? EMPTY_HISTORY;
  const [selectedStores, setSelectedStores] = useStoredSetting(
    'claimedVisiblePlatforms',
    [...DISPLAY_STORE_ORDER],
  );
  const [query, setQuery] = useState('');

  const showSearch = history.length >= SEARCH_SHOW_THRESHOLD;
  const chipStores = storesPresentInList(history);
  const filtered = history.filter(
    (item) =>
      matchesStoreFilter(item, chipStores, selectedStores) &&
      (!showSearch || matchesSearchQuery(item.title, query)),
  );
  const monthBuckets = groupHistoryByMonth(filtered);

  function onSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape' && query !== '') {
      e.preventDefault();
      e.stopPropagation();
      setQuery('');
    }
  }

  return (
    <div className="panel-body">
      {history.length === 0 ? (
        <p className="empty-placeholder">
          Claimed and owned free games appear here automatically.
        </p>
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
                    placeholder="Search claimed games..."
                    aria-label="Search claimed games"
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
                  totals={countByStore(history)}
                />
              )}
            </div>
          )}

          {filtered.length === 0 && (
            <p className="empty-placeholder">No claimed games match your search.</p>
          )}

          {monthBuckets.map((bucket) => (
            <section
              key={bucket.key}
              className="grouped-section"
              aria-label={bucket.label}
            >
              <div className="section-row-head">
                <h2 className="section-eyebrow">{bucket.label}</h2>
                <span className="section-count">{bucket.items.length}</span>
              </div>
              <ul className="owned-stack">
                {bucket.items.map((item, idx) => {
                  const slug = storeAccentSlug(item.platform);
                  const inner = (
                    <>
                      <ArtworkThumb src={item.img ?? ''} lazy className="owned-thumb" />
                      <div className="offer-details">
                        <p className="owned-title" translate="no" dir="auto">
                          {item.title}
                        </p>
                        <p className="owned-meta">
                          <span className={`store-dot dot-${slug}`} aria-hidden="true" />
                          <span translate="no">{formatOfferRoute(item)}</span>
                        </p>
                      </div>
                      <span className="history-date-badge">
                        {formatHistoryDay(item.claimedAt)}
                      </span>
                    </>
                  );
                  return (
                    <li
                      key={`${item.claimedAt}|${item.platform}|${item.title}|${idx}`}
                      className="offer-card owned-row"
                    >
                      {item.link ? (
                        <a
                          className="offer-main-link"
                          href={item.link}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {inner}
                        </a>
                      ) : (
                        <div className="offer-main-link">{inner}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          <div className="history-footer-bar">
            <button
              type="button"
              className="btn btn-ghost export-csv-btn"
              onClick={() => downloadHistoryCsv(history)}
            >
              <VectorIcon name="download" size={12} /> Export CSV
            </button>
          </div>
        </>
      )}
    </div>
  );
}
