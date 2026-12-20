import { browser } from 'wxt/browser';
import { formatRunStatus } from './format.ts';
import { useLiveStorageValue } from './hooks.ts';

interface HeaderBarProps {
  onOpenHistory: () => void;
}

export function HeaderBar({ onOpenHistory }: HeaderBarProps) {
  const counter = useLiveStorageValue('counter', 0) ?? 0;
  const isClaiming = useLiveStorageValue('isClaiming', false) === true;
  const listOnly = useLiveStorageValue('listOnly', false) === true;
  const progress = useLiveStorageValue('claimProgress', null);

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
        <h1 className="brand-title">Free Games Claim</h1>
        <p className="brand-subline">
          <button type="button" className="claimed-counter-btn" onClick={onOpenHistory}>
            {counter === 1 ? '1 game claimed' : `${counter} games claimed`}
          </button>
          {isClaiming && (
            <span className="run-live-pill" role="status" aria-live="polite">
              {formatRunStatus(listOnly, progress)}
            </span>
          )}
        </p>
      </div>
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
            ? 'Claiming...'
            : 'Claim now'}
      </button>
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
