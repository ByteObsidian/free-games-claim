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
import { writeStorage } from '@/src/core/storage.ts';
import {
  isWheelPrizeSettled,
  readGiftBundleSerialKeys,
  readIndieGalaLoginFromDom,
  readWheelSpinPrize,
} from '@/src/stores/indiegala/adapter.ts';

export default defineContentScript({
  registration: 'runtime',
  matches: ['https://www.indiegala.com/*'],
  runAt: 'document_idle',
  main() {
    if (!runOncePerPage('_fgcIndieGalaWheelLoaded')) return;

    void (async () => {
      const loggedIn = await pollFor(() => readIndieGalaLoginFromDom(document), 5_000);
      if (loggedIn === true) {
        await browser.runtime
          .sendMessage({
            target: 'background',
            action: 'recordLogin',
            data: { platform: StoreId.IndieGala, loggedIn: true },
          })
          .catch(() => undefined);
      }
    })();

    browser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as RuntimeMessage | undefined;
      if (!msg || msg.target !== 'content') return undefined;

      if (msg.action === 'spinWheel') {
        void handleDailyWheelSpin();
        return Promise.resolve(true);
      }
      if (msg.action === 'revealGiftKey') {
        void handleGiftBundleReveal(msg.data.password);
        return Promise.resolve(true);
      }
      return undefined;
    });
  },
});

async function sendBg(message: RuntimeMessage): Promise<void> {
  await browser.runtime.sendMessage(message).catch(() => undefined);
}

async function handleDailyWheelSpin(): Promise<void> {
  try {
    const spinBtn = await pollFor(() => {
      for (const btn of document.querySelectorAll('button')) {
        if ((btn.textContent?.trim().toLowerCase() ?? '') === 'spin') return btn;
      }
      return null;
    }, 10_000, 250);

    if (!spinBtn) {
      if (readIndieGalaLoginFromDom(document) !== true) {
        await sendBg({ target: 'background', action: 'wheelSignedOut' });
      }
      return;
    }

    await sleep(randomBetween(120, 480));
    dispatchUserClick(spinBtn);

    const prize = await pollFor(() => readWheelSpinPrize(document), 8_000, 250);
    if (!prize) return;

    await writeStorage('indieGalaWheelLastPrize', prize);
    await pollFor(() => isWheelPrizeSettled(document), 10_000, 250);
    await sendBg({
      target: 'background',
      action: 'wheelSpun',
      data: { label: prize.label },
    });
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}

async function handleGiftBundleReveal(password: string | null): Promise<void> {
  try {
    for (const container of document.querySelectorAll('.profile-private-page-library-key-cont')) {
      const serialInput = container.querySelector<HTMLInputElement>(
        'input.profile-private-page-library-key-serial',
      );
      if (serialInput?.value.trim()) continue;

      const revealBtn = container.querySelector<HTMLElement>('[onclick*="getSerialKey"]');
      if (!revealBtn) continue;

      const passcodeField = container.querySelector<HTMLInputElement>(
        'input.profile-private-page-library-passcode',
      );
      if (passcodeField && password) {
        passcodeField.value = password;
      }

      await sleep(randomBetween(120, 380));
      dispatchUserClick(revealBtn);
      await pollFor(
        () =>
          container
            .querySelector<HTMLInputElement>('input.profile-private-page-library-key-serial')
            ?.value.trim() || null,
        10_000,
        250,
      );
    }

    const keys = readGiftBundleSerialKeys(document);
    await sendBg({
      target: 'background',
      action: 'giftKeysRead',
      data: { giftUrl: location.href, keys },
    });
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}
