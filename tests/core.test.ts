import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import {
  computeBadgeVisual,
  MISSING_EPIC_BUTTON_MARKER,
  REPO_ISSUES_NEW_URL,
  REPO_URL,
  scrubDiagnosticLine,
  visibleHealthProblem,
} from '@/src/core/diagnostics.ts';
import { ScheduleMode } from '@/src/core/models.ts';
import {
  applyOptionalHostPermissions,
  hasAccessFor,
  originsForRequest,
  type AccessGroup,
} from '@/src/core/permissions.ts';
import {
  isScheduledRunDue,
  isWaitingForFirstRun,
} from '@/src/core/scheduler.ts';
import { mutateStorage, readStorage } from '@/src/core/storage.ts';

beforeEach(() => {
  fakeBrowser.reset();
});

describe('Optional host permission manifest rules', () => {
  const baseManifest = {
    permissions: ['storage', 'tabs', 'scripting', 'alarms'],
    optional_permissions: ['notifications'],
    host_permissions: [
      'https://store.steampowered.com/*',
      'https://store-site-backend-static-ipv4.ak.epicgames.com/*',
      'https://www.gog.com/*',
    ],
  };

  it('keeps only Steam and Epic static API as required host_permissions in MV3 and excludes epicStore from optional_host_permissions', () => {
    const mv3 = applyOptionalHostPermissions(baseManifest, 3);
    expect(mv3.host_permissions).toEqual([
      'https://store.steampowered.com/*',
      'https://store-site-backend-static-ipv4.ak.epicgames.com/*',
    ]);
    expect(mv3.optional_host_permissions).toContain('https://www.gog.com/*');
    expect(mv3.optional_host_permissions).not.toContain('https://store.epicgames.com/*');
  });

  it('places epicStore and all optional store origins into optional_permissions on MV2', () => {
    const mv2 = applyOptionalHostPermissions(baseManifest, 2);
    expect(mv2.optional_permissions).toContain('https://store.epicgames.com/*');
    expect(mv2.optional_permissions).toContain('https://www.gog.com/*');
    expect(mv2.optional_permissions).toContain('notifications');
  });

  it('bundles all Prime-linked groups into one permission request when enabling Prime Gaming', () => {
    const origins = originsForRequest('primeGamingCheck');
    expect(origins).toContain('https://luna.amazon.com/*');
    expect(origins).toContain('https://www.gog.com/*');
    expect(origins).toContain('https://account.microsoft.com/*');
    expect(origins).toContain('https://promo.legacygames.com/*');
    expect(hasAccessFor('primeGamingClaimGog', new Set<AccessGroup>(['primeGaming']))).toBe(false);
    expect(
      hasAccessFor('primeGamingClaimGog', new Set<AccessGroup>(['primeGaming', 'gog'])),
    ).toBe(true);
  });
});

describe('Serialized storage queue', () => {
  it('preserves every concurrent read-modify-write update without lost writes', async () => {
    await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        mutateStorage('epicClaimed', [], async (prev) => {
          await new Promise((r) => setTimeout(r, 2));
          return [...prev, `p/game-${idx}`];
        }),
      ),
    );
    const saved = await readStorage('epicClaimed', []);
    expect(saved).toHaveLength(12);
  });
});

describe('Scheduler due checks and first-run grace window', () => {
  const now = new Date('2026-12-20T18:30:00.000Z');

  it('holds scheduled checks during the 30-minute fresh-install grace period', () => {
    const future = new Date(now.getTime() + 15 * 60_000).toISOString();
    expect(isWaitingForFirstRun(future, null, now)).toBe(true);
    expect(isWaitingForFirstRun(future, now.toISOString(), now)).toBe(false);
  });

  it('evaluates daily target hour and recurring intervals accurately', () => {
    const localEvening = new Date(2026, 11, 20, 19, 5);
    const yesterday = new Date(2026, 11, 19, 19, 10).toISOString();
    expect(isScheduledRunDue(ScheduleMode.Daily, 18, yesterday, localEvening)).toBe(true);
    expect(isScheduledRunDue(ScheduleMode.Daily, 21, yesterday, localEvening)).toBe(false);
    expect(
      isScheduledRunDue(
        ScheduleMode.Hourly,
        null,
        new Date(now.getTime() - 61 * 60_000).toISOString(),
        now,
      ),
    ).toBe(true);
  });
});

describe('Diagnostics, health grace windows, and repository branding', () => {
  it('points repository and issue URLs exclusively to ByteObsidian/free-games-claim', () => {
    expect(REPO_URL).toBe('https://github.com/ByteObsidian/free-games-claim');
    expect(REPO_ISSUES_NEW_URL).toBe(
      'https://github.com/ByteObsidian/free-games-claim/issues/new',
    );
  });

  it('scrubs query strings and email addresses from diagnostic lines', () => {
    const scrubbed = scrubDiagnosticLine(
      'Failed at https://promo.legacygames.com/deal?extCode=SECRET for user@example.com',
    );
    expect(scrubbed).not.toContain('SECRET');
    expect(scrubbed).not.toContain('user@example.com');
    expect(scrubbed).toContain('https://promo.legacygames.com/deal');
  });

  it('applies 20h network grace after prior success and 2h grace on missing Epic buy button', () => {
    const now = new Date('2026-12-20T20:00:00.000Z');
    const oneHourAgo = new Date(now.getTime() - 60 * 60_000).toISOString();
    const twentyTwoHoursAgo = new Date(now.getTime() - 22 * 60 * 60_000).toISOString();

    expect(
      visibleHealthProblem(
        {
          lastOkAt: twentyTwoHoursAgo,
          lastError: { problem: 'network', detail: 'Timeout', at: oneHourAgo, since: oneHourAgo },
        },
        now,
      ),
    ).toBeNull();

    expect(
      visibleHealthProblem(
        {
          lastOkAt: null,
          lastError: { problem: 'network', detail: 'Timeout', at: oneHourAgo, since: oneHourAgo },
        },
        now,
      ),
    ).not.toBeNull();

    expect(
      visibleHealthProblem(
        {
          lastOkAt: twentyTwoHoursAgo,
          lastError: {
            problem: 'changed',
            detail: `${MISSING_EPIC_BUTTON_MARKER}: none`,
            at: oneHourAgo,
            since: oneHourAgo,
          },
        },
        now,
      ),
    ).toBeNull();
  });

  it('computes toolbar badge state priorities cleanly', () => {
    expect(
      computeBadgeVisual({
        isRunning: true,
        needsAttention: true,
        counter: 10,
        badgeSeenCounter: 5,
        listOnly: false,
        waitingCount: 0,
      }).text,
    ).toBe('…');

    expect(
      computeBadgeVisual({
        isRunning: false,
        needsAttention: true,
        counter: 10,
        badgeSeenCounter: 5,
        listOnly: false,
        waitingCount: 0,
      }).text,
    ).toBe('!');

    expect(
      computeBadgeVisual({
        isRunning: false,
        needsAttention: false,
        counter: 10,
        badgeSeenCounter: 7,
        listOnly: false,
        waitingCount: 0,
      }).text,
    ).toBe('3');
  });
});
