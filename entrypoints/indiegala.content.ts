import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import {
  dispatchUserClick,
  pollFor,
  randomBetween,
  runOncePerPage,
  sleep,
} from '@/src/core/dom.ts';
import { StoreId, type RuntimeMessage } from '@/src/core/models.ts';
import {
  extractIndieGalaProductUuid,
  extractIndieGalaSlug,
  parseIndieGalaFreebiesHtml,
  readIndieGalaLoginFromDom,
  sendIndieGalaClaimAjax,
} from '@/src/stores/indiegala/adapter.ts';

export default defineContentScript({
  registration: 'runtime',
  matches: ['https://freebies.indiegala.com/*'],
  runAt: 'document_idle',
  main() {
    if (!runOncePerPage('_fgcIndieGalaContentLoaded')) return;

    void (async () => {
      const state = await pollFor(() => {
        const s = readIndieGalaLoginFromDom(document);
        return s !== null ? { value: s } : null;
      }, 5_000);
      if (state) {
        await browser.runtime
          .sendMessage({
            target: 'background',
            action: 'recordLogin',
            data: { platform: StoreId.IndieGala, loggedIn: state.value },
          })
          .catch(() => undefined);
      }
    })();

    browser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as RuntimeMessage | undefined;
      if (!msg || msg.target !== 'content') return undefined;

      if (msg.action === 'getFreeGames') {
        void handleFallbackList();
        return Promise.resolve(true);
      }
      if (msg.action === 'claimGames') {
        void handleFreebieClaim();
        return Promise.resolve(true);
      }
      return undefined;
    });
  },
});

async function sendBg(message: RuntimeMessage): Promise<void> {
  await browser.runtime.sendMessage(message).catch(() => undefined);
}

async function handleFallbackList(): Promise<void> {
  try {
    const parsed = parseIndieGalaFreebiesHtml(document.documentElement.outerHTML);
    await sendBg({
      target: 'background',
      action: 'claimFreeGames',
      data: { platform: StoreId.IndieGala, games: parsed.games },
    });
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}

async function handleFreebieClaim(): Promise<void> {
  const slug = extractIndieGalaSlug(location.href);
  try {
    const adultGate = document.querySelector<HTMLElement>('a.adult-check-confirm');
    if (adultGate) {
      await sleep(randomBetween(120, 450));
      dispatchUserClick(adultGate);
      await sleep(400);
    }

    const csrfToken =
      document
        .querySelector<HTMLInputElement>('input[name="csrfmiddlewaretoken"]')
        ?.getAttribute('value') ?? '';
    const productId = extractIndieGalaProductUuid(document.documentElement.outerHTML);

    if (!csrfToken || !productId || !slug) {
      await sendBg({
        target: 'background',
        action: 'indieGalaClaimResult',
        data: { slug, outcome: 'unreadable' },
      });
      return;
    }

    const outcome = await sendIndieGalaClaimAjax(productId, slug, csrfToken);
    await sendBg({
      target: 'background',
      action: 'indieGalaClaimResult',
      data: { slug, outcome },
    });

    if (outcome === 'claimed') {
      await sendBg({
        target: 'background',
        action: 'claimConfirmed',
        data: { platform: StoreId.IndieGala },
      });
    }
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}
