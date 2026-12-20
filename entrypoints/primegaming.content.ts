import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { dispatchUserClick, pollFor, runOncePerPage, sleep } from '@/src/core/dom.ts';
import { StoreId, type RuntimeMessage } from '@/src/core/models.ts';
import { GOG_REDEEM_URL } from '@/src/stores/gog/adapter.ts';
import {
  extractPrimeRedeemCodeFromDom,
  findPrimeDetailsClaimButton,
  isPrimeCardCollected,
  parsePrimeClaimsDom,
  readPrimeLoginFromDom,
} from '@/src/stores/prime/claimsDom.ts';
import {
  detectPrimeExternalStore,
  PRIME_EXTERNAL_STORE_LABELS,
} from '@/src/stores/prime/luna.ts';
import {
  buildRedeemHandoffUrl,
  stashManualRedeemFallback,
} from '@/src/stores/redeemers/handoff.ts';
import { resolveLegacyPromoUrl } from '@/src/stores/redeemers/legacy.ts';
import { MICROSOFT_REDEEM_URL } from '@/src/stores/redeemers/microsoft.ts';

export default defineContentScript({
  registration: 'runtime',
  matches: ['https://gaming.amazon.com/*', 'https://luna.amazon.com/*'],
  runAt: 'document_idle',
  main() {
    if (!runOncePerPage('_fgcPrimeContentLoaded')) return;

    void (async () => {
      const info = await pollFor(() => {
        const res = readPrimeLoginFromDom(document);
        return res.loggedIn !== null ? res : null;
      }, 5_000);
      if (info && info.loggedIn !== null) {
        await browser.runtime
          .sendMessage({
            target: 'background',
            action: 'recordLogin',
            data: {
              platform: StoreId.Prime,
              loggedIn: info.loggedIn,
              hasPrime: info.hasPrime,
            },
          })
          .catch(() => undefined);
      }
    })();

    browser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as RuntimeMessage | undefined;
      if (!msg || msg.target !== 'content') return undefined;

      if (msg.action === 'getFreeGames') {
        void handleFallbackClaimsPage();
        return Promise.resolve(true);
      }
      if (msg.action === 'claimGames') {
        if (/\/claims\/[^/]+\/dp\//i.test(location.pathname)) {
          void handleExternalOfferDetailsClaim();
        } else {
          void handleInPlaceOffersClaim();
        }
        return Promise.resolve(true);
      }
      return undefined;
    });
  },
});

async function sendBg(message: RuntimeMessage): Promise<void> {
  await browser.runtime.sendMessage(message).catch(() => undefined);
}

async function handleFallbackClaimsPage(): Promise<void> {
  try {
    const gamesTab = document.querySelector<HTMLElement>('button[data-type="Game"]');
    if (gamesTab) dispatchUserClick(gamesTab);

    const listEl = await pollFor(
      () => document.querySelector('div[data-a-target="offer-list-FGWP_FULL"]'),
      10_000,
      500,
    );
    if (!listEl) return;

    await pollFor(() => document.querySelector('.item-card__action'), 10_000, 500);
    const cards = parsePrimeClaimsDom(document);

    await sendBg({
      target: 'background',
      action: 'claimFreeGames',
      data: {
        platform: StoreId.Prime,
        games: cards.map((c) => c.offer),
      },
    });
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}

async function handleInPlaceOffersClaim(): Promise<void> {
  try {
    const cards = parsePrimeClaimsDom(document);
    for (const card of cards) {
      if (!card.inPlaceButton || card.offer.claimed) continue;
      const root = card.inPlaceButton.closest('[class*="item-card"]') ?? card.inPlaceButton;
      dispatchUserClick(card.inPlaceButton);
      const collected = await pollFor(() => isPrimeCardCollected(root), 5_000, 250);
      if (collected) {
        await sendBg({
          target: 'background',
          action: 'claimConfirmed',
          data: {
            platform: StoreId.Prime,
            title: card.offer.title,
            store: 'Amazon Games',
          },
        });
      }
    }
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}

async function handleExternalOfferDetailsClaim(): Promise<void> {
  const startUrl = location.href;
  const startPath = location.pathname.replace(/\/+$/, '');
  const externalStore = detectPrimeExternalStore(startUrl);
  const title =
    document.querySelector('h1')?.textContent?.trim() || 'Prime Gaming Offer';

  const getBtn = await pollFor(() => findPrimeDetailsClaimButton(document), 8_000, 250);
  if (!getBtn || getBtn.disabled) {
    await sendBg({ target: 'background', action: 'closeTab' });
    return;
  }

  dispatchUserClick(getBtn);

  const deadline = Date.now() + 8_000;
  let status: 'claimed' | 'link-required' | 'stalled' = 'stalled';

  while (Date.now() < deadline) {
    await sleep(250);
    if (location.href !== startUrl) {
      const nextPath = location.pathname.replace(/\/+$/, '');
      status = nextPath === `${startPath}/details` ? 'claimed' : 'link-required';
      break;
    }
    if (!findPrimeDetailsClaimButton(document)) {
      status = 'claimed';
      break;
    }
  }

  // Account linking page requires manual user sign-in -> leave tab open
  if (status === 'link-required') return;
  if (status !== 'claimed') {
    await sendBg({ target: 'background', action: 'closeTab' });
    return;
  }

  if (!externalStore || externalStore === 'Epic' || externalStore === 'AmazonGames') {
    await sendBg({
      target: 'background',
      action: 'claimConfirmed',
      data: {
        platform: StoreId.Prime,
        title,
        store: externalStore ? PRIME_EXTERNAL_STORE_LABELS[externalStore] : undefined,
      },
    });
    await sendBg({ target: 'background', action: 'closeTab' });
    return;
  }

  // External code stores: GOG, Microsoft Store (Windows), Legacy Games
  const code = await pollFor(() => extractPrimeRedeemCodeFromDom(document), 5_000, 250);
  if (!code) {
    // Code didn't render — keep tab open & store link in pending redemptions
    await stashManualRedeemFallback({
      code: '',
      platform: PRIME_EXTERNAL_STORE_LABELS[externalStore],
      title,
      redeemUrl: location.href,
    });
    return;
  }

  if (externalStore === 'GOG') {
    location.href = buildRedeemHandoffUrl(GOG_REDEEM_URL, code, title);
    return;
  }
  if (externalStore === 'Windows') {
    location.href = buildRedeemHandoffUrl(MICROSOFT_REDEEM_URL, code, title);
    return;
  }
  if (externalStore === 'Legacy') {
    const promoUrl = resolveLegacyPromoUrl(document, startUrl, code, title);
    if (promoUrl) {
      location.href = promoUrl;
    } else {
      await stashManualRedeemFallback({
        code,
        platform: 'Legacy Games',
        title,
        redeemUrl: location.href,
      });
    }
  }
}
