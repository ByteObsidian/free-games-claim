import { browser } from 'wxt/browser';
import { ScheduleMode } from './models.ts';

export const ALARM_CHECK = 'checkFreeGames';
export const ALARM_FIRST_RUN = 'firstClaim';
export const ALARM_OFFLINE_RETRY = 'retryAfterOffline';

export const FIRST_RUN_DELAY_MINUTES = 30;
export const FIRST_RUN_BUSY_RETRY_MINUTES = 5;
export const OFFLINE_RETRY_MINUTES = 15;

export const KEEP_ALIVE_MS = 3_000;
export const TAB_SPACING_MS = 3_000;
export const EPIC_CHECKOUT_PAUSE_MIN_MS = 30_000;
export const EPIC_CHECKOUT_PAUSE_MAX_MS = 90_000;
export const EPIC_TAB_TIMEOUT_MS = 15 * 60_000;

export const FREQUENCY_MINUTES: Record<ScheduleMode, number> = {
  [ScheduleMode.Startup]: 0,
  [ScheduleMode.Hourly]: 60,
  [ScheduleMode.Every6Hours]: 360,
  [ScheduleMode.Every12Hours]: 720,
  [ScheduleMode.Daily]: 1440,
};

export function isAutoClaimEnabled(stored: unknown): boolean {
  return stored !== false;
}

export function isDifferentCalendarDay(previousIso: unknown, now: Date = new Date()): boolean {
  if (typeof previousIso !== 'string' || !previousIso) return true;
  const parsed = new Date(previousIso);
  if (Number.isNaN(parsed.getTime())) return true;
  return parsed.toDateString() !== now.toDateString();
}

export function nextTopOfHour(now: Date = new Date()): Date {
  const next = new Date(now);
  next.setHours(next.getHours() + 1, 0, 0, 0);
  return next;
}

export function isValidClaimHour(hour: unknown): hour is number {
  return typeof hour === 'number' && Number.isInteger(hour) && hour >= 0 && hour <= 23;
}

export function isScheduledRunDue(
  mode: ScheduleMode,
  claimHour: number | null,
  lastOpened: string | null,
  now: Date = new Date(),
): boolean {
  if (mode === ScheduleMode.Startup) {
    return isDifferentCalendarDay(lastOpened, now);
  }
  if (mode === ScheduleMode.Daily && isValidClaimHour(claimHour)) {
    return isDifferentCalendarDay(lastOpened, now) && now.getHours() >= claimHour;
  }
  if (!lastOpened) return true;
  const prevMs = Date.parse(lastOpened);
  if (Number.isNaN(prevMs)) return true;
  const periodMs = FREQUENCY_MINUTES[mode] * 60_000;
  // Allow slight 1-minute alarm jitter
  return now.getTime() - prevMs >= periodMs - 60_000;
}

export function isWaitingForFirstRun(
  firstClaimAt: unknown,
  lastOpened: unknown,
  now: Date = new Date(),
): boolean {
  if (typeof lastOpened === 'string' && !Number.isNaN(Date.parse(lastOpened))) {
    return false;
  }
  if (typeof firstClaimAt !== 'string') return false;
  const dueMs = Date.parse(firstClaimAt);
  if (Number.isNaN(dueMs)) return false;
  return dueMs > now.getTime();
}

export async function configureRecurringAlarm(
  mode: ScheduleMode,
  claimHour: number | null,
  now: Date = new Date(),
): Promise<void> {
  await browser.alarms.clear(ALARM_CHECK);
  if (mode === ScheduleMode.Startup) return;

  if (mode === ScheduleMode.Daily && isValidClaimHour(claimHour)) {
    await browser.alarms.create(ALARM_CHECK, {
      when: nextTopOfHour(now).getTime(),
      periodInMinutes: 60,
    });
    return;
  }

  const minutes = FREQUENCY_MINUTES[mode] || 1440;
  await browser.alarms.create(ALARM_CHECK, {
    delayInMinutes: minutes,
    periodInMinutes: minutes,
  });
}

// Keeps MV3 service worker alive across pauses longer than Chrome's ~30s idle cutoff.
export async function sleepWithKeepAlive(totalMs: number): Promise<void> {
  let remaining = Math.max(0, totalMs);
  while (remaining > 0) {
    const step = Math.min(KEEP_ALIVE_MS, remaining);
    await new Promise((resolve) => setTimeout(resolve, step));
    remaining -= step;
    try {
      await browser.runtime.getPlatformInfo();
    } catch {
      // Ignore during test teardown
    }
  }
}

export async function waitUntilTabCloses(
  tabId: number,
  maxWaitMs: number = EPIC_TAB_TIMEOUT_MS,
): Promise<'closed' | 'timeout'> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, KEEP_ALIVE_MS));
    try {
      const tab = await browser.tabs.get(tabId);
      if (!tab) return 'closed';
    } catch {
      return 'closed';
    }
  }
  return 'timeout';
}
