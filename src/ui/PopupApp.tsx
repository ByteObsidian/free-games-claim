import { type KeyboardEvent, useEffect, useRef } from 'react';
import { browser } from 'wxt/browser';
import {
  clearBadgeOnPopupOpen,
  openGitHubIssueReport,
  REPO_URL,
} from '@/src/core/diagnostics.ts';
import { PopupTab } from '@/src/core/models.ts';
import { AlertsBanner } from './AlertsBanner.tsx';
import { ConfigPanel } from './ConfigPanel.tsx';
import { HeaderBar } from './HeaderBar.tsx';
import { HistoryPanel } from './HistoryPanel.tsx';
import {
  useAggregatedOffers,
  useNewOfferTracker,
  usePreloadCardArt,
  useStoredSetting,
} from './hooks.ts';
import { OverviewPanel } from './OverviewPanel.tsx';

const TAB_SEQUENCE: readonly PopupTab[] = [
  PopupTab.Games,
  PopupTab.Claimed,
  PopupTab.Settings,
];

const tabDomId = (tab: PopupTab) => `fgc-tab-${tab}`;
const panelDomId = (tab: PopupTab) => `fgc-panel-${tab}`;

export function PopupApp() {
  const [activeTab, setActiveTab] = useStoredSetting('activeTab', PopupTab.Games);
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const offers = useAggregatedOffers();
  const newTracker = useNewOfferTracker(offers);
  usePreloadCardArt(offers);

  const unseenTabBadge = activeTab !== PopupTab.Games ? newTracker.count : 0;

  useEffect(() => {
    clearBadgeOnPopupOpen().catch(() => undefined);
    browser.runtime
      .sendMessage({ target: 'background', action: 'recheckLogins' })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (activeTab === PopupTab.Settings) {
      browser.runtime
        .sendMessage({ target: 'background', action: 'recheckLogins' })
        .catch(() => undefined);
    }
  }, [activeTab]);

  function onTablistKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const idx = Math.max(0, TAB_SEQUENCE.indexOf(activeTab));
    const isRtl = document.documentElement.dir === 'rtl';
    let nextIdx: number | null = null;

    if (e.key === 'ArrowRight') {
      nextIdx = (idx + (isRtl ? -1 : 1) + TAB_SEQUENCE.length) % TAB_SEQUENCE.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (idx + (isRtl ? 1 : -1) + TAB_SEQUENCE.length) % TAB_SEQUENCE.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = TAB_SEQUENCE.length - 1;
    }

    if (nextIdx === null) return;
    e.preventDefault();
    setActiveTab(TAB_SEQUENCE[nextIdx]);
    tabButtonRefs.current[nextIdx]?.focus();
  }

  return (
    <div className="popup-shell">
      <HeaderBar onOpenHistory={() => setActiveTab(PopupTab.Claimed)} />
      <AlertsBanner />

      <div className="nav-shell">
        <div
          className="nav-tablist"
          role="tablist"
          aria-label="Extension sections"
          onKeyDown={onTablistKeyDown}
        >
          <button
            ref={(el) => {
              tabButtonRefs.current[0] = el;
            }}
            type="button"
            role="tab"
            id={tabDomId(PopupTab.Games)}
            aria-controls={panelDomId(PopupTab.Games)}
            aria-selected={activeTab === PopupTab.Games}
            tabIndex={activeTab === PopupTab.Games ? 0 : -1}
            className={`nav-tab-btn${activeTab === PopupTab.Games ? ' is-active' : ''}`}
            onClick={() => setActiveTab(PopupTab.Games)}
          >
            Free Games
            {unseenTabBadge > 0 && (
              <span className="tab-unseen-count">{unseenTabBadge}</span>
            )}
          </button>

          <button
            ref={(el) => {
              tabButtonRefs.current[1] = el;
            }}
            type="button"
            role="tab"
            id={tabDomId(PopupTab.Claimed)}
            aria-controls={panelDomId(PopupTab.Claimed)}
            aria-selected={activeTab === PopupTab.Claimed}
            tabIndex={activeTab === PopupTab.Claimed ? 0 : -1}
            className={`nav-tab-btn${activeTab === PopupTab.Claimed ? ' is-active' : ''}`}
            onClick={() => setActiveTab(PopupTab.Claimed)}
          >
            Claimed
          </button>

          <button
            ref={(el) => {
              tabButtonRefs.current[2] = el;
            }}
            type="button"
            role="tab"
            id={tabDomId(PopupTab.Settings)}
            aria-controls={panelDomId(PopupTab.Settings)}
            aria-selected={activeTab === PopupTab.Settings}
            tabIndex={activeTab === PopupTab.Settings ? 0 : -1}
            className={`nav-tab-btn${activeTab === PopupTab.Settings ? ' is-active' : ''}`}
            onClick={() => setActiveTab(PopupTab.Settings)}
          >
            Settings
          </button>
        </div>
      </div>

      <main
        id={panelDomId(activeTab)}
        role="tabpanel"
        aria-labelledby={tabDomId(activeTab)}
        className="tab-stage"
        key={activeTab}
      >
        {activeTab === PopupTab.Games && (
          <OverviewPanel offers={offers} newTracker={newTracker} />
        )}
        {activeTab === PopupTab.Claimed && <HistoryPanel />}
        {activeTab === PopupTab.Settings && <ConfigPanel />}
      </main>

      <footer className="popup-footer">
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
          GitHub
        </a>
        <button
          type="button"
          className="footer-link-btn"
          onClick={() => void openGitHubIssueReport()}
        >
          Report an issue
        </button>
      </footer>
    </div>
  );
}
