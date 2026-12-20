import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { pollFor, runOncePerPage, sleep } from '@/src/core/dom.ts';
import { StoreId, type GameOffer, type RuntimeMessage } from '@/src/core/models.ts';
import {
  classifySteamKeyDom,
  consumeSteamAgeGateMark,
  extractFreeSubIdFromProductDom,
  isSteamAgeGateUrl,
  saveSteamAgeGateMark,
} from '@/src/stores/steam/actions.ts';
import { cleanSteamLink } from '@/src/stores/steam/catalog.ts';

export default defineContentScript({
  matches: ['https://store.steampowered.com/*'],
  runAt: 'document_idle',
  main() {
    if (!runOncePerPage('_fgcSteamContentLoaded')) return;

    // Passively update Steam login state from page header
    const actionsEl = document.querySelector('#global_actions');
    if (actionsEl) {
      const loggedIn = actionsEl.querySelector('#account_pulldown') !== null;
      void browser.runtime
        .sendMessage({
          target: 'background',
          action: 'recordLogin',
          data: { platform: StoreId.Steam, loggedIn },
        })
        .catch(() => undefined);
    }

    if (consumeSteamAgeGateMark(location.href)) {
      void claimSteamProductPage(true);
    }

    browser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as RuntimeMessage | undefined;
      if (!msg || msg.target !== 'content') return undefined;

      if (msg.action === 'getFreeGames') {
        void scrapeFallbackSearchPage();
        return Promise.resolve(true);
      }
      if (msg.action === 'claimGames') {
        void claimSteamProductPage(false);
        return Promise.resolve(true);
      }
      if (msg.action === 'activateSteamKey') {
        void handleKeyActivationPage(msg.data.title);
        return Promise.resolve(true);
      }
      return undefined;
    });
  },
});

async function sendBg<R = unknown>(message: RuntimeMessage): Promise<R | undefined> {
  try {
    return (await browser.runtime.sendMessage(message)) as R;
  } catch {
    return undefined;
  }
}

async function scrapeFallbackSearchPage(): Promise<void> {
  try {
    const container = await pollFor(
      () => document.querySelector('div#search_result_container'),
      5_000,
    );
    if (!container) return;

    let country: string | null = null;
    const cfgRaw = document.querySelector('#application_config')?.getAttribute('data-config');
    if (cfgRaw) {
      try {
        const parsed = JSON.parse(cfgRaw) as { COUNTRY?: string };
        if (parsed.COUNTRY && /^[A-Z]{2}$/.test(parsed.COUNTRY)) {
          country = parsed.COUNTRY;
        }
      } catch {
        country = null;
      }
    }

    const games: GameOffer[] = [];
    for (const row of container.querySelectorAll('a.search_result_row:not(.ds_owned)')) {
      const rawPrice = row.querySelector('[data-price-final]')?.getAttribute('data-price-final') ?? '';
      if (/^\d+$/.test(rawPrice) && Number(rawPrice) > 0) continue;

      const href = row.getAttribute('href') ?? '';
      const title = row.querySelector('span.title')?.textContent?.trim() ?? '';
      if (!href || !title) continue;
      const img =
        row.querySelector('img')?.getAttribute('src') || '/icon/128.png';

      games.push({
        title,
        platform: StoreId.Steam,
        link: cleanSteamLink(href),
        img,
      });
    }

    await sendBg({
      target: 'background',
      action: 'claimFreeGames',
      data: { platform: StoreId.Steam, games, country },
    });
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}

async function claimSteamProductPage(afterAgeGate: boolean): Promise<void> {
  if (isSteamAgeGateUrl(location.href)) {
    if (afterAgeGate) {
      await sendBg({
        target: 'background',
        action: 'recordHealth',
        data: {
          platform: StoreId.Steam,
          stage: 'claim',
          ok: false,
          problem: 'changed',
          detail: 'Steam age check persisted after submission',
        },
      });
      await sendBg({ target: 'background', action: 'closeTab' });
      return;
    }

    saveSteamAgeGateMark(location.href);
    const res = await sendBg<string>({ target: 'background', action: 'steamPassAgeCheck' });
    if (res === 'sent') {
      // Wait up to 30s for Steam's age-gate redirect to replace this document
      await sleep(30_000);
    }
    await sendBg({
      target: 'background',
      action: 'recordHealth',
      data: {
        platform: StoreId.Steam,
        stage: 'claim',
        ok: false,
        problem: 'changed',
        detail: 'Steam age gate form could not be passed',
      },
    });
    await sendBg({ target: 'background', action: 'closeTab' });
    return;
  }

  try {
    await pollFor(
      () =>
        document.querySelectorAll('div.game_area_purchase_game').length > 0 ? true : null,
      5_000,
      500,
    );

    const sub = extractFreeSubIdFromProductDom(document);
    if (sub.kind === 'no-free-offer') {
      await sendBg({ target: 'background', action: 'steamClaimNoFreeOffer' });
      return;
    }
    if (sub.kind === 'changed') {
      await sendBg({
        target: 'background',
        action: 'recordHealth',
        data: {
          platform: StoreId.Steam,
          stage: 'claim',
          ok: false,
          problem: 'changed',
          detail: sub.detail,
        },
      });
      return;
    }

    const outcome = await sendBg<'sent' | 'signed-out' | 'no-form' | 'failed'>({
      target: 'background',
      action: 'steamAddFreeLicense',
      data: { subId: sub.subId },
    });

    if (outcome === 'sent') {
      await sendBg({
        target: 'background',
        action: 'recordHealth',
        data: { platform: StoreId.Steam, stage: 'claim', ok: true },
      });
      await sendBg({
        target: 'background',
        action: 'claimConfirmed',
        data: { platform: StoreId.Steam },
      });
    } else if (outcome === 'signed-out') {
      await sendBg({
        target: 'background',
        action: 'recordLogin',
        data: { platform: StoreId.Steam, loggedIn: false },
      });
    } else if (outcome === 'no-form') {
      await sendBg({
        target: 'background',
        action: 'recordHealth',
        data: {
          platform: StoreId.Steam,
          stage: 'claim',
          ok: false,
          problem: 'changed',
          detail: 'Steam free-license form missing or pointed outside /freelicense/',
        },
      });
    } else {
      await sendBg({
        target: 'background',
        action: 'recordHealth',
        data: {
          platform: StoreId.Steam,
          stage: 'claim',
          ok: false,
          problem: 'network',
          detail: 'Steam free-license submission failed',
        },
      });
    }
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}

async function handleKeyActivationPage(title: string): Promise<void> {
  try {
    if (location.pathname.startsWith('/login')) {
      const redir = new URLSearchParams(location.search).get('redir') ?? '';
      const key =
        (redir ? new URL(redir, location.origin).searchParams.get('key') : null) ?? '';
      await sendBg({
        target: 'background',
        action: 'steamKeyResult',
        data: { key, title, outcome: 'signed-out' },
      });
      return;
    }

    const keyInput = await pollFor(
      () => document.querySelector<HTMLInputElement>('#product_key'),
      5_000,
    );
    const key = keyInput?.value.trim() ?? new URLSearchParams(location.search).get('key') ?? '';
    if (!keyInput || !key) {
      await sendBg({
        target: 'background',
        action: 'steamKeyResult',
        data: { key, title, outcome: 'failed' },
      });
      return;
    }

    const submitted = await sendBg<boolean>({
      target: 'background',
      action: 'steamRegisterKey',
    });
    if (!submitted) {
      await sendBg({
        target: 'background',
        action: 'steamKeyResult',
        data: { key, title, outcome: 'failed' },
      });
      return;
    }

    const result = await pollFor(() => classifySteamKeyDom(document), 20_000, 250);
    await sendBg({
      target: 'background',
      action: 'steamKeyResult',
      data: {
        key,
        title,
        outcome: result?.outcome ?? 'failed',
        products: result?.products,
        message: result?.message,
      },
    });
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}
