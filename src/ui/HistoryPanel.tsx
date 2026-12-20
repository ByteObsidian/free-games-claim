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
          {showSearch && (
            <input
              type="search"
              className="search-field"
              placeholder="Search claimed games..."
              aria-label="Search claimed games"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKeyDown}
            />
          )}

          {chipStores.length > 1 && (
            <StoreFilterChips
              platforms={chipStores}
              selected={selectedStores}
              onChange={setSelectedStores}
              totals={countByStore(history)}
            />
          )}

          {filtered.length === 0 && (
            <p className="empty-placeholder">No claimed games match your search.</p>
          )}

          {monthBuckets.map((bucket) => (
            <section
              key={bucket.key}
              className="history-month-group"
              aria-label={bucket.label}
            >
              <h2 className="section-caption">{bucket.label}</h2>
              <ul className="history-list">
                {bucket.items.map((item, idx) => {
                  const inner = (
                    <>
                      <ArtworkThumb src={item.img ?? ''} lazy />
                      <div className="offer-details">
                        <p className="offer-title" translate="no" dir="auto">
                          {item.title}
                        </p>
                        <p className="offer-submeta">
                          <span className="offer-store-tag" translate="no">
                            {formatOfferRoute(item)}
                          </span>
                        </p>
                      </div>
                      <span className="history-date-col">
                        {formatHistoryDay(item.claimedAt)}
                      </span>
                    </>
                  );
                  return (
                    <li
                      key={`${item.claimedAt}|${item.platform}|${item.title}|${idx}`}
                      className="offer-card is-compact"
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
              className="inline-action-btn with-icon"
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
