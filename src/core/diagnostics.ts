import { browser } from 'wxt/browser';
import {
  DISPLAY_STORE_ORDER,
  StoreId,
  type ActivityEntry,
  type GameOffer,
  type HealthIssue,
  type HealthKind,
  type StoreStageHealth,
} from './models.ts';
import { mutateStorage, readAllStorage, readStorage, writeStorage } from './storage.ts';

export const REPO_URL = 'https://github.com/ByteObsidian/free-games-claim';
export const REPO_ISSUES_NEW_URL = 'https://github.com/ByteObsidian/free-games-claim/issues/new';

export const MAX_ACTIVITY_ENTRIES = 30;
export const NETWORK_GRACE_MS = 20 * 60 * 60 * 1000;
export const MISSING_BUTTON_GRACE_MS = 2 * 60 * 60 * 1000;
export const MISSING_BUTTON_STREAK_MS = 72 * 60 * 60 * 1000;

export const MISSING_EPIC_BUTTON_MARKER = 'missing-buy-button';

export function scrubDiagnosticLine(text: string): string {
  return text
    .replace(/https?:\/\/[^\s)]+/g, (raw) => {
      try {
        const u = new URL(raw);
        return `${u.origin}${u.pathname}`;
      } catch {
        return '[url]';
      }
    })
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
}

export async function appendActivity(text: string, now: Date = new Date()): Promise<void> {
  const clean = scrubDiagnosticLine(text);
  if (!clean) return;
  await mutateStorage('activityLog', [], (log) => {
    const entry: ActivityEntry = { at: now.toISOString(), text: clean };
    return [entry, ...(Array.isArray(log) ? log : [])].slice(0, MAX_ACTIVITY_ENTRIES);
  });
}

export async function appendDailyActivity(text: string, now: Date = new Date()): Promise<void> {
  const clean = scrubDiagnosticLine(text);
  if (!clean) return;
  const cutoff = now.getTime() - 24 * 60 * 60 * 1000;
  await mutateStorage('activityLog', [], (log) => {
    const entries = Array.isArray(log) ? log : [];
    const seenRecently = entries.some(
      (item) => item.text === clean && Date.parse(item.at) >= cutoff,
    );
    if (seenRecently) return entries;
    return [{ at: now.toISOString(), text: clean }, ...entries].slice(0, MAX_ACTIVITY_ENTRIES);
  });
}

export async function recordRuntimeError(context: string, err: unknown, now: Date = new Date()): Promise<void> {
  const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const line = scrubDiagnosticLine(`error in background (${context}): ${detail}`);
  const cutoff = now.getTime() - 60 * 60 * 1000;
  await mutateStorage('activityLog', [], (log) => {
    const entries = Array.isArray(log) ? log : [];
    if (entries.some((item) => item.text === line && Date.parse(item.at) >= cutoff)) {
      return entries;
    }
    return [{ at: now.toISOString(), text: line }, ...entries].slice(0, MAX_ACTIVITY_ENTRIES);
  });
}

const HEALTH_PREFIX: Record<StoreId, string> = {
  [StoreId.Epic]: 'epic',
  [StoreId.Steam]: 'steam',
  [StoreId.GOG]: 'gog',
  [StoreId.IndieGala]: 'indieGala',
  [StoreId.Prime]: 'primeGaming',
};

export function stageHealthStorageKey(
  platform: StoreId,
  stage: 'check' | 'claim',
): `${string}Health` {
  const base = HEALTH_PREFIX[platform];
  return (stage === 'check' ? `${base}Health` : `${base}ClaimHealth`) as `${string}Health`;
}

export async function recordStageOk(
  platform: StoreId,
  stage: 'check' | 'claim',
  now: Date = new Date(),
): Promise<void> {
  const key = stageHealthStorageKey(platform, stage);
  const iso = now.toISOString();
  await mutateStorage(key, { lastOkAt: null, lastError: null }, (prev) => {
    const existing = prev ?? { lastOkAt: null, lastError: null };
    const lastErr = existing.lastError;
    // Preserve recent missing-button streak across another game's OK for up to 72h
    if (
      lastErr &&
      lastErr.detail.includes(MISSING_EPIC_BUTTON_MARKER) &&
      now.getTime() - Date.parse(lastErr.at) < MISSING_BUTTON_STREAK_MS
    ) {
      return { lastOkAt: iso, lastError: lastErr };
    }
    return { lastOkAt: iso, lastError: null };
  });
}

export async function recordStageFailure(
  platform: StoreId,
  stage: 'check' | 'claim',
  problem: HealthKind,
  detail: string,
  now: Date = new Date(),
): Promise<void> {
  const key = stageHealthStorageKey(platform, stage);
  const iso = now.toISOString();
  const cleanDetail = scrubDiagnosticLine(detail);
  await mutateStorage(key, { lastOkAt: null, lastError: null }, (prev) => {
    const existing = prev ?? { lastOkAt: null, lastError: null };
    const prevErr = existing.lastError;
    let since = iso;

    if (problem === 'network' && prevErr?.problem === 'network') {
      since = prevErr.since ?? prevErr.at;
    } else if (
      cleanDetail.includes(MISSING_EPIC_BUTTON_MARKER) &&
      prevErr?.detail.includes(MISSING_EPIC_BUTTON_MARKER)
    ) {
      since = prevErr.since ?? prevErr.at;
    }

    return {
      lastOkAt: existing.lastOkAt,
      lastError: { problem, detail: cleanDetail, at: iso, since },
    };
  });
}

export function visibleHealthProblem(
  health: StoreStageHealth | null | undefined,
  now: Date = new Date(),
): HealthIssue | null {
  const err = health?.lastError;
  if (!err) return null;

  const atMs = Date.parse(err.at);
  const sinceMs = Date.parse(err.since ?? err.at);
  // Clock rolled back -> surface immediately
  if (!Number.isNaN(atMs) && !Number.isNaN(sinceMs) && sinceMs > atMs) {
    return err;
  }

  if (err.problem === 'network') {
    if (!health?.lastOkAt) return err;
    if (Number.isNaN(sinceMs)) return err;
    return now.getTime() - sinceMs >= NETWORK_GRACE_MS ? err : null;
  }

  if (err.detail.includes(MISSING_EPIC_BUTTON_MARKER)) {
    if (Number.isNaN(sinceMs)) return err;
    return now.getTime() - sinceMs >= MISSING_BUTTON_GRACE_MS ? err : null;
  }

  return err;
}

export function latestStoreProblem(
  checkHealth: StoreStageHealth | null | undefined,
  claimHealth: StoreStageHealth | null | undefined,
  now: Date = new Date(),
): HealthIssue | null {
  const a = visibleHealthProblem(checkHealth, now);
  const b = visibleHealthProblem(claimHealth, now);
  if (!a || !b) return a ?? b;
  return a.at >= b.at ? a : b;
}

export interface BadgeVisual {
  text: string;
  color: string;
}

export function computeBadgeVisual(params: {
  isRunning: boolean;
  needsAttention: boolean;
  counter: number;
  badgeSeenCounter: number | null;
  listOnly: boolean;
  waitingCount: number;
}): BadgeVisual {
  if (params.isRunning) {
    return { text: '…', color: '#f59e0b' };
  }
  if (params.needsAttention) {
    return { text: '!', color: '#ef4444' };
  }
  const unseenClaims =
    params.badgeSeenCounter === null ? 0 : Math.max(0, params.counter - params.badgeSeenCounter);
  if (unseenClaims > 0) {
    return { text: unseenClaims > 99 ? '99+' : String(unseenClaims), color: '#10b981' };
  }
  if (params.listOnly && params.waitingCount > 0) {
    return { text: params.waitingCount > 99 ? '99+' : String(params.waitingCount), color: '#3b82f6' };
  }
  return { text: '', color: '#10b981' };
}

export async function setToolbarBadge(badge: BadgeVisual): Promise<void> {
  const api = browser.action ?? (browser as unknown as { browserAction?: typeof browser.action }).browserAction;
  if (!api) return;
  await api.setBadgeText({ text: badge.text });
  if (badge.text) {
    await api.setBadgeBackgroundColor({ color: badge.color });
  }
}

export async function clearBadgeOnPopupOpen(): Promise<void> {
  const counter = (await readStorage('counter', 0)) ?? 0;
  await writeStorage('badgeSeenCounter', counter);
  const api = browser.action ?? (browser as unknown as { browserAction?: typeof browser.action }).browserAction;
  await api?.setBadgeText({ text: '' });
}

export async function buildDiagnosticsReport(context?: {
  platform?: StoreId;
  problem?: HealthKind;
}): Promise<string> {
  const data = await readAllStorage();
  const manifest = browser.runtime.getManifest();
  const lines: string[] = [
    `Extension: Free Games Claim v${manifest.version}`,
    `Browser: ${navigator.userAgent}`,
    `Schedule: ${String(data.claimFrequency ?? 'daily')}${data.claimHour != null ? ` @ ${data.claimHour}:00` : ''}${data.listOnly ? ' (list-only)' : ''}`,
    `Last check: ${String(data.lastCheckAt ?? 'never')}`,
  ];

  if (context?.platform) {
    lines.push(`Reported store: ${context.platform} (${context.problem ?? 'general'})`);
  }

  lines.push('', 'Stores:');
  for (const store of DISPLAY_STORE_ORDER) {
    const prefix = HEALTH_PREFIX[store];
    const enabled = data[`${prefix}Check`] ?? (store === StoreId.Epic || store === StoreId.Steam);
    const loggedIn = data[`${prefix}LoggedIn`];
    const checkErr = (data[`${prefix}Health`] as StoreStageHealth | undefined)?.lastError;
    const claimErr = (data[`${prefix}ClaimHealth`] as StoreStageHealth | undefined)?.lastError;
    const errSummary = [checkErr && `check=${checkErr.problem}: ${checkErr.detail}`, claimErr && `claim=${claimErr.problem}: ${claimErr.detail}`]
      .filter(Boolean)
      .join(' | ');
    lines.push(
      `- ${store}: on=${String(enabled)}, login=${String(loggedIn ?? 'unknown')}${errSummary ? `, errors=[${errSummary}]` : ''}`,
    );
  }

  const epicClaimed = new Set<string>(Array.isArray(data.epicClaimed) ? (data.epicClaimed as string[]) : []);
  const gameLists: Array<[StoreId, unknown]> = [
    [StoreId.Epic, data.epicGames],
    [StoreId.Steam, data.steamGames],
    [StoreId.GOG, data.gogGames],
    [StoreId.IndieGala, data.indieGalaGames],
    [StoreId.Prime, data.primeGamingGames],
  ];
  lines.push('', 'Listed games:');
  for (const [store, rawList] of gameLists) {
    const list = Array.isArray(rawList) ? (rawList as GameOffer[]) : [];
    for (const g of list.slice(0, 15)) {
      const isOwned = g.claimed || [...epicClaimed].some((k) => g.link.includes(`/${k}`));
      lines.push(`- [${store}] ${g.title} (${isOwned ? 'claimed' : g.unavailable ? 'region-blocked' : 'unclaimed'})`);
    }
  }

  const log = Array.isArray(data.activityLog) ? (data.activityLog as ActivityEntry[]) : [];
  if (log.length > 0) {
    lines.push('', 'Recent activity:');
    for (const item of log.slice(0, 20)) {
      lines.push(`- ${item.at}: ${item.text}`);
    }
  }

  return lines.join('\n');
}

export async function openGitHubIssueReport(context?: {
  platform?: StoreId;
  problem?: HealthKind;
}): Promise<void> {
  const diagnostics = await buildDiagnosticsReport(context);
  const isFirefox = navigator.userAgent.includes('Firefox/');

  if (isFirefox) {
    try {
      await navigator.clipboard.writeText(diagnostics);
    } catch {
      // Clipboard best-effort
    }
    await browser.tabs.create({ url: `${REPO_ISSUES_NEW_URL}?template=bug-report.yml` });
    return;
  }

  const url = new URL(REPO_ISSUES_NEW_URL);
  url.searchParams.set('template', 'bug-report.yml');
  if (context?.platform) {
    url.searchParams.set('title', `[${context.platform}] ${context.problem ?? 'Issue'} report`);
  }
  // Keep URL well below GitHub's ~8 KB query limit
  url.searchParams.set('diagnostics', diagnostics.slice(0, 4500));
  await browser.tabs.create({ url: url.toString() });
}
