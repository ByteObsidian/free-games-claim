import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { isElementVisible, pollFor, runOncePerPage, sleep } from '@/src/core/dom.ts';
import { StoreId, type RuntimeMessage } from '@/src/core/models.ts';
import {
  fetchGogOwnedIds,
  parseGogHomepageGiveaway,
  probeGogSession,
  sendGogClaimRequest,
} from '@/src/stores/gog/adapter.ts';
import {
  readRedeemHandoffParams,
  runTwoStepCodeSubmit,
  sendRemovePendingCode,
  stashManualRedeemFallback,
} from '@/src/stores/redeemers/handoff.ts';

export default defineContentScript({
  registration: 'runtime',
  matches: ['https://www.gog.com/*'],
  runAt: 'document_idle',
  main() {
    if (!runOncePerPage('_fgcGogContentLoaded')) return;

    // Authoritative first-party GOG session check on every gog.com visit
    void (async () => {
      const session = await probeGogSession().catch(() => null);
      if (session && session.loggedIn !== null) {
        await browser.runtime
          .sendMessage({
            target: 'background',
            action: 'recordLogin',
            data: { platform: StoreId.GOG, loggedIn: session.loggedIn },
          })
          .catch(() => undefined);
      }
    })();

    const redeemParams = readRedeemHandoffParams(location.search, 'GOG game');
    if (redeemParams) {
      const retryUrl = location.href;
      void handleGogCodeRedeem(redeemParams.code, redeemParams.title, retryUrl);
    }

    browser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as RuntimeMessage | undefined;
      if (!msg || msg.target !== 'content') return undefined;

      if (msg.action === 'getFreeGames') {
        void handleGogTabFallbackCheck();
        return Promise.resolve(true);
      }
      if (msg.action === 'claimGames') {
        void handleGogGiveawayClaim();
        return Promise.resolve(true);
      }
      return undefined;
    });
  },
});

async function sendBg(message: RuntimeMessage): Promise<void> {
  await browser.runtime.sendMessage(message).catch(() => undefined);
}

async function handleGogTabFallbackCheck(): Promise<void> {
  try {
    const session = await probeGogSession();
    if (session.loggedIn === false) {
      await sendBg({
        target: 'background',
        action: 'recordLogin',
        data: { platform: StoreId.GOG, loggedIn: false },
      });
      return;
    }

    let giveaway = null;
    try {
      giveaway = parseGogHomepageGiveaway(document.documentElement.outerHTML);
    } catch {
      giveaway = null;
    }

    if (giveaway) {
      const list = [{ ...giveaway, ...(session.isClaimed ? { claimed: true } : {}) }];
      await sendBg({
        target: 'background',
        action: 'claimFreeGames',
        data: { platform: StoreId.GOG, games: list },
      });
    }
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}

async function handleGogGiveawayClaim(): Promise<void> {
  try {
    const outcome = await sendGogClaimRequest();
    if (outcome === 'unauthorized') {
      await sendBg({
        target: 'background',
        action: 'recordLogin',
        data: { platform: StoreId.GOG, loggedIn: false },
      });
    } else if (outcome === 'claimed') {
      await sendBg({
        target: 'background',
        action: 'recordLogin',
        data: { platform: StoreId.GOG, loggedIn: true },
      });
      await sendBg({
        target: 'background',
        action: 'recordHealth',
        data: { platform: StoreId.GOG, stage: 'claim', ok: true },
      });
      await sendBg({
        target: 'background',
        action: 'claimConfirmed',
        data: { platform: StoreId.GOG },
      });
    } else if (outcome === 'already-claimed') {
      await sendBg({
        target: 'background',
        action: 'recordLogin',
        data: { platform: StoreId.GOG, loggedIn: true },
      });
      await sendBg({
        target: 'background',
        action: 'recordHealth',
        data: { platform: StoreId.GOG, stage: 'claim', ok: true },
      });
    }
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}

async function handleGogCodeRedeem(
  code: string,
  title: string,
  retryUrl: string,
): Promise<void> {
  const input = await pollFor(() => {
    const el = document.querySelector<HTMLInputElement>('#codeInput');
    return isElementVisible(el) ? el : null;
  }, 5_000, 500);

  if (!input) {
    await stashManualRedeemFallback({ code, platform: 'GOG', title, redeemUrl: retryUrl });
    return;
  }

  const ownedBefore = await fetchGogOwnedIds();
  const submitOutcome = await runTwoStepCodeSubmit({
    doc: document,
    input,
    code,
    buttonLabels: ['Continue', 'Redeem'],
  });

  const confirmDeadline = Date.now() + (submitOutcome === 'redeemed' ? 15_000 : 0);
  let confirmed = false;

  do {
    if (document.querySelector('.success-message') !== null) {
      confirmed = true;
      break;
    }
    if (ownedBefore !== null) {
      const ownedNow = await fetchGogOwnedIds();
      if (ownedNow && [...ownedNow].some((id) => !ownedBefore.has(id))) {
        confirmed = true;
        break;
      }
    }
    if (Date.now() < confirmDeadline) {
      await sleep(1_500);
    }
  } while (Date.now() < confirmDeadline);

  if (confirmed) {
    await sendBg({
      target: 'background',
      action: 'claimConfirmed',
      data: { platform: StoreId.Prime, title, store: 'GOG' },
    });
    await sendRemovePendingCode(code);
    await sendBg({ target: 'background', action: 'closeTab' });
  } else {
    // Leave tab open so the user can solve Turnstile captcha or finish manually
    await stashManualRedeemFallback({ code, platform: 'GOG', title, redeemUrl: retryUrl });
  }
}
