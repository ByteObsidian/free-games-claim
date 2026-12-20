import { browser } from 'wxt/browser';
import { formatRunStatus } from './format.ts';
import { useLiveStorageValue } from './hooks.ts';
import { VectorIcon } from './Icons.tsx';

export function isFullTabOrAndroid(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    document.documentElement.classList.contains('full-tab') ||
    document.documentElement.classList.contains('android') ||
    new URLSearchParams(location.search).get('view') === 'tab'
  );
}

export function openExtensionInTab(extraParams?: Record<string, string>): void {
  const params = new URLSearchParams({ view: 'tab', ...extraParams });
  const url = browser.runtime.getURL(`/popup.html?${params.toString()}`);
  void browser.tabs.create({ url });
}

interface HeaderBarProps {
  onOpenHistory: () => void;
}

export function HeaderBar({ onOpenHistory }: HeaderBarProps) {
  const counter = useLiveStorageValue('counter', 0) ?? 0;
  const isClaiming = useLiveStorageValue('isClaiming', false) === true;
  const isCheckingOnly = useLiveStorageValue('isCheckingOnly', false) === true;
  const listOnly = useLiveStorageValue('listOnly', false) === true;
  const progress = useLiveStorageValue('claimProgress', null);
  const showPopout = !isFullTabOrAndroid();
  const showCheckingState = listOnly || isCheckingOnly;

  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : null;

  function triggerManualRun() {
    void browser.runtime.sendMessage({ target: 'background', action: 'claim' });
  }

  return (
    <header className="header-bar">
      <img className="brand-icon" src="/icon/48.png" alt="" />
      <div className="brand-meta">
        <h1 className="brand-title">Claim Epic, Steam, GOG, Prime for free</h1>
        <p className="brand-subline">
          <button type="button" className="claimed-counter-btn" onClick={onOpenHistory}>
            {counter === 1 ? '1 game claimed' : `${counter} games claimed`}
          </button>
          {isClaiming && (
            <span className="run-live-pill" role="status" aria-live="polite">
              {formatRunStatus(showCheckingState, progress)}
            </span>
          )}
        </p>
      </div>
      <div className="header-actions">
        {showPopout && (
          <button
            type="button"
            className="btn-icon-only header-popout-btn"
            title="Open in tab"
            aria-label="Open extension in a full tab"
            onClick={() => openExtensionInTab()}
          >
            <VectorIcon name="external" size={14} />
          </button>
        )}
        <button
          type="button"
          className="btn btn-accent header-run-btn"
          disabled={isClaiming}
          onClick={triggerManualRun}
        >
          {listOnly
            ? isClaiming
              ? 'Checking...'
              : 'Check now'
            : isClaiming
              ? isCheckingOnly
                ? 'Checking...'
                : 'Claiming...'
              : 'Claim now'}
        </button>
      </div>
      {isClaiming && (
        <span
          className={`header-progress-track${progressPct === null ? ' is-indeterminate' : ''}`}
          aria-hidden="true"
        >
          <span
            className="header-progress-fill"
            style={progressPct !== null ? { width: `${progressPct}%` } : undefined}
          />
        </span>
      )}
    </header>
  );
}
