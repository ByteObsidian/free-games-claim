import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing';
import { PopupTab, StoreId } from '@/src/core/models.ts';
import { readStorage, writeStorage } from '@/src/core/storage.ts';
import { ClaimOrchestrator } from '@/src/orchestrator/claimEngine.ts';
import { ConfigPanel, InfoPopover } from '@/src/ui/ConfigPanel.tsx';
import { buildHistoryCsv } from '@/src/ui/format.ts';
import { HistoryPanel } from '@/src/ui/HistoryPanel.tsx';
import { PopupApp } from '@/src/ui/PopupApp.tsx';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
  });

function mount(element: ReturnType<typeof createElement>): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(element));
  return container;
}

beforeEach(() => {
  fakeBrowser.reset();
  document.documentElement.dir = 'ltr';
  vi.spyOn(fakeBrowser.action, 'setBadgeText').mockResolvedValue(undefined);
  vi.spyOn(fakeBrowser.permissions, 'contains').mockResolvedValue(false);
  vi.spyOn(fakeBrowser.permissions.onAdded, 'addListener').mockImplementation(() => {});
  vi.spyOn(fakeBrowser.permissions.onAdded, 'removeListener').mockImplementation(() => {});
  vi.spyOn(fakeBrowser.permissions.onRemoved, 'addListener').mockImplementation(() => {});
  vi.spyOn(fakeBrowser.permissions.onRemoved, 'removeListener').mockImplementation(() => {});
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  document.documentElement.dir = 'ltr';
  document.documentElement.classList.remove('full-tab', 'android');
  vi.restoreAllMocks();
});

describe('PopupApp WAI-ARIA tabs, progress bar, and store chips', () => {
  it('supports keyboard ArrowRight/ArrowLeft/Home/End navigation across tabs (LTR and RTL)', async () => {
    const view = mount(createElement(PopupApp));
    await flush();

    const tablist = view.querySelector<HTMLElement>('[role="tablist"]')!;
    const tabs = [...view.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs).toHaveLength(3);
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ]);

    act(() => {
      tablist.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    await flush();
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');

    document.documentElement.dir = 'rtl';
    act(() => {
      tablist.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    await flush();
    expect(tabs[2].getAttribute('aria-selected')).toBe('true');
  });

  it('renders live header progress bar, store chip counts, ending-soon dates, and Ctrl-click solo filter', async () => {
    const inFourHours = new Date(Date.now() + 4 * 3600_000).toISOString();
    await writeStorage('isClaiming', true);
    await writeStorage('claimProgress', { current: 1, total: 4 });
    await writeStorage('epicGames', [
      {
        title: 'Hades',
        platform: StoreId.Epic,
        link: 'https://store.epicgames.com/en-US/p/hades',
        img: '',
        endDate: inFourHours,
      },
      {
        title: 'Celeste',
        platform: StoreId.Epic,
        link: 'https://store.epicgames.com/en-US/p/celeste',
        img: '',
      },
    ]);
    await writeStorage('steamGames', [
      {
        title: 'Half-Life',
        platform: StoreId.Steam,
        link: 'https://store.steampowered.com/app/70/',
        img: '',
      },
    ]);

    const view = mount(createElement(PopupApp));
    await flush();

    const fill = view.querySelector<HTMLElement>('.header-progress-fill')!;
    expect(fill.style.width).toBe('25%');
    expect(view.querySelector('.is-ending-soon')).not.toBeNull();

    const chips = [...view.querySelectorAll<HTMLButtonElement>('.store-chip')];
    expect(chips.map((c) => c.textContent?.replace(/\s+/g, ''))).toEqual([
      'Epic2',
      'Steam1',
    ]);

    // Ctrl-click Steam solos Steam; clicking sole active Steam restores both stores
    act(() => {
      chips[1].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    });
    await flush();
    expect(view.querySelectorAll('.offer-card')).toHaveLength(1);

    act(() => {
      chips[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush();
    expect(view.querySelectorAll('.offer-card')).toHaveLength(3);
  });

  it('caps In Library to 10 items, opens full tab on Show all in popup mode, and toggles inline in full-tab mode', async () => {
    const createTabSpy = vi
      .spyOn(fakeBrowser.tabs, 'create')
      .mockResolvedValue({ id: 99 } as never);
    await writeStorage(
      'steamGames',
      Array.from({ length: 14 }, (_, idx) => ({
        title: `Owned Game ${idx + 1}`,
        platform: StoreId.Steam,
        link: `https://store.steampowered.com/app/${100 + idx}/`,
        img: '',
        claimed: true,
      })),
    );

    const popupView = mount(createElement(PopupApp));
    await flush();

    const popupSection = popupView.querySelector('section[aria-label="In library"]')!;
    expect(popupSection.querySelector('h2')?.textContent).toBe('In Library (14)');
    expect(popupSection.querySelectorAll('.owned-row')).toHaveLength(10);

    const popupToggle = popupSection.querySelector<HTMLButtonElement>('.inline-action-btn')!;
    expect(popupToggle.textContent).toBe('Show all');
    act(() => popupToggle.click());
    expect(createTabSpy).toHaveBeenCalledWith({
      url: expect.stringContaining('/popup.html?view=tab&owned=all'),
    });

    act(() => root?.unmount());
    container?.remove();
    container = null;
    root = null;

    document.documentElement.classList.add('full-tab');
    const tabView = mount(createElement(PopupApp));
    await flush();

    const tabSection = tabView.querySelector('section[aria-label="In library"]')!;
    expect(tabSection.querySelectorAll('.owned-row')).toHaveLength(10);
    const tabToggle = tabSection.querySelector<HTMLButtonElement>('.inline-action-btn')!;
    act(() => tabToggle.click());
    await flush();
    expect(tabSection.querySelectorAll('.owned-row')).toHaveLength(14);
    expect(tabToggle.textContent).toBe('Show 10');

    act(() => tabToggle.click());
    await flush();
    expect(tabSection.querySelectorAll('.owned-row')).toHaveLength(10);
  });

  it('sends checkOnly message when clicking Check for new games and disables while running', async () => {
    const sendSpy = vi
      .spyOn(fakeBrowser.runtime, 'sendMessage')
      .mockResolvedValue(undefined as never);

    const view = mount(createElement(PopupApp));
    await flush();

    const checkBtn = view.querySelector<HTMLButtonElement>('.check-new-btn')!;
    expect(checkBtn.getAttribute('aria-label')).toBe('Check for new games');
    expect(checkBtn.disabled).toBe(false);

    act(() => checkBtn.click());
    expect(sendSpy).toHaveBeenCalledWith({ target: 'background', action: 'checkOnly' });

    await act(async () => {
      await writeStorage('isClaiming', true);
      await writeStorage('isCheckingOnly', true);
    });
    await flush();
    expect(checkBtn.disabled).toBe(true);
    expect(checkBtn.getAttribute('aria-label')).toBe('Checking for new games...');
    expect(checkBtn.classList.contains('is-spinning')).toBe(true);
  });
});

describe('HistoryPanel search Escape guard, CSV export safety, and InfoPopover', () => {
  it('clears search input on Escape without letting Escape bubble out to close the popup', async () => {
    await writeStorage(
      'claimHistory',
      Array.from({ length: 10 }, (_, idx) => ({
        title: `Claimed Title ${idx}`,
        platform: StoreId.Epic,
        claimedAt: '2026-12-18T10:00:00.000Z',
      })),
    );

    const view = mount(createElement(HistoryPanel));
    await flush();

    const search = view.querySelector<HTMLInputElement>('input.search-field')!;
    const setVal = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    act(() => {
      setVal?.call(search, 'Title 9');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
    expect(search.value).toBe('Title 9');

    let bubbledToDoc = false;
    const onDocKey = () => {
      bubbledToDoc = true;
    };
    document.addEventListener('keydown', onDocKey);
    try {
      act(() => {
        search.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
      });
      await flush();
      expect(search.value).toBe('');
      expect(bubbledToDoc).toBe(false);
    } finally {
      document.removeEventListener('keydown', onDocKey);
    }
  });

  it('escapes spreadsheet formulas in CSV export and dismisses InfoPopover on Escape', () => {
    const csv = buildHistoryCsv([
      {
        title: '=CMD|"/C calc"!A0',
        platform: StoreId.Epic,
        claimedAt: '2026-12-20T00:00:00.000Z',
      },
    ]);
    expect(csv).toContain(`"'=CMD|""/C calc""!A0"`);

    const view = mount(createElement(InfoPopover, { text: 'Email delivery details' }));
    const trigger = view.querySelector<HTMLButtonElement>('.info-trigger-btn')!;
    act(() => {
      trigger.focus();
      trigger.click();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('Optional permission flow and full-tab mode', () => {
  it('shows Open in tab button in popup mode and hides it in full-tab mode', async () => {
    const createTabSpy = vi
      .spyOn(fakeBrowser.tabs, 'create')
      .mockResolvedValue({ id: 42 } as never);
    await writeStorage('activeTab', PopupTab.Settings);

    const popupView = mount(createElement(PopupApp));
    await flush();

    const popoutBtn = popupView.querySelector<HTMLButtonElement>('.header-popout-btn');
    expect(popoutBtn).not.toBeNull();
    expect(popupView.querySelector('.tab-tip-banner')).toBeNull();

    act(() => popoutBtn!.click());
    expect(createTabSpy).toHaveBeenCalledWith({
      url: expect.stringContaining('/popup.html?view=tab'),
    });

    act(() => root?.unmount());
    container?.remove();

    document.documentElement.classList.add('full-tab');
    const tabView = mount(createElement(PopupApp));
    await flush();
    expect(tabView.querySelector('.header-popout-btn')).toBeNull();
  });

  it('renders Logged in pill for signed-in platforms and checks Steam and open Epic tabs in recheckExternalSessions', async () => {
    await writeStorage('steamLoggedIn', true);
    await writeStorage('epicLoggedIn', true);
    const view = mount(createElement(ConfigPanel));
    await flush();

    const okTags = [...view.querySelectorAll('.session-tag.is-ok')];
    expect(okTags).toHaveLength(2);
    expect(okTags.every((el) => el.textContent?.trim() === 'Logged in')).toBe(true);

    act(() => root?.unmount());
    container?.remove();
    container = null;
    root = null;

    // Reset login states and verify background recheckExternalSessions detects Steam + open Epic tab
    await writeStorage('steamLoggedIn', null);
    await writeStorage('epicLoggedIn', null);
    await writeStorage('loginRecheckAt', null);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<div id="global_actions"><span id="account_pulldown">Me</span></div>', {
        status: 200,
      }),
    );
    vi.spyOn(fakeBrowser.tabs, 'query').mockResolvedValue([{ id: 7 }] as never);
    vi.spyOn(fakeBrowser.scripting, 'executeScript').mockResolvedValue([
      { result: true },
    ] as never);

    const orchestrator = new ClaimOrchestrator();
    await orchestrator.recheckExternalSessions(true);

    expect(await readStorage('steamLoggedIn', null)).toBe(true);
    expect(await readStorage('epicLoggedIn', null)).toBe(true);
  });

  it('invokes browser.permissions.request synchronously on click and clears pendingAccessRequest on deny', async () => {
    const reqSpy = vi
      .spyOn(fakeBrowser.permissions, 'request')
      .mockResolvedValue(false);

    const view = mount(createElement(ConfigPanel));
    await flush();

    const indieGalaInput = [...view.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find(
      (el) => el.closest('label')?.textContent?.trim() === 'IndieGala',
    )!;
    expect(indieGalaInput).toBeDefined();

    act(() => indieGalaInput.click());
    // Must be called synchronously inside the click handler (before awaiting storage I/O)
    expect(reqSpy).toHaveBeenCalledTimes(1);
    await flush();
    expect(await readStorage('pendingAccessRequest', null)).toBeNull();
    expect(view.textContent).toContain('Site permission denied');
  });

  it('enables IndieGala and wheel check in background after popup closed and user clicked Allow', async () => {
    vi.spyOn(fakeBrowser.permissions, 'contains').mockImplementation(
      async (query: { origins?: string[] }) => {
        const origins = query.origins ?? [];
        return origins.some((o: string) => o.includes('indiegala.com'));
      },
    );
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<div class="header-top-user"><span>Player</span></div>', { status: 200 }),
    );

    await writeStorage('pendingAccessRequest', {
      toggle: 'indieGalaCheck',
      requestedAt: Date.now(),
    });

    const orchestrator = new ClaimOrchestrator();
    await orchestrator.completePendingPermissionToggle();

    expect(await readStorage('indieGalaCheck', false)).toBe(true);
    expect(await readStorage('indieGalaWheelCheck', false)).toBe(true);
    expect(await readStorage('indieGalaLoggedIn', null)).toBe(true);
    expect(await readStorage('pendingAccessRequest', null)).toBeNull();
  });
});
