import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { pollFor, runOncePerPage, sleep } from '@/src/core/dom.ts';
import { StoreId } from '@/src/core/models.ts';
import { readStorage, writeStorage } from '@/src/core/storage.ts';
import {
  readRedeemHandoffParams,
  runTwoStepCodeSubmit,
  sendRemovePendingCode,
  stashManualRedeemFallback,
} from '@/src/stores/redeemers/handoff.ts';
import {
  findMicrosoftCodeInput,
  isMicrosoftBuyNowFramePath,
  MICROSOFT_STASH_MAX_AGE_MS,
  MICROSOFT_SUBMIT_LABELS,
} from '@/src/stores/redeemers/microsoft.ts';

export default defineContentScript({
  registration: 'runtime',
  matches: [
    'https://account.microsoft.com/billing/redeem*',
    'https://www.microsoft.com/store/purchase/buynowui/*',
  ],
  allFrames: true,
  runAt: 'document_idle',
  main() {
    if (!runOncePerPage('_fgcMicrosoftRedeemLoaded')) return;

    if (location.hostname === 'account.microsoft.com') {
      void stashTopFrameCode();
      return;
    }

    if (isMicrosoftBuyNowFramePath(location.pathname)) {
      void consumeAndRedeemInIframe();
    }
  },
});

async function stashTopFrameCode(): Promise<void> {
  const handoff = readRedeemHandoffParams(location.search, 'Microsoft Store game');
  if (!handoff) return;

  const existing = await readStorage('pendingMicrosoftRedeemCode', null);
  if (existing && existing.code !== handoff.code) {
    await stashManualRedeemFallback({
      code: existing.code,
      platform: 'Microsoft Store',
      title: existing.title,
      redeemUrl: existing.redeemUrl,
    });
  }

  await writeStorage('pendingMicrosoftRedeemCode', {
    code: handoff.code,
    title: handoff.title,
    redeemUrl: location.href,
    stashedAt: Date.now(),
  });
}

async function consumeAndRedeemInIframe(): Promise<void> {
  const deadline = Date.now() + 10_000;
  let resolved: {
    code: string;
    title: string;
    redeemUrl: string;
    stashedAt: number;
  } | null = null;

  while (Date.now() < deadline) {
    const entry = await readStorage('pendingMicrosoftRedeemCode', null);
    if (entry) {
      const age = Date.now() - entry.stashedAt;
      if (age >= 0 && age <= MICROSOFT_STASH_MAX_AGE_MS) {
        resolved = entry;
        break;
      }
    }
    await sleep(250);
  }

  if (!resolved) {
    const expired = await readStorage('pendingMicrosoftRedeemCode', null);
    if (expired) {
      await writeStorage('pendingMicrosoftRedeemCode', null);
      await stashManualRedeemFallback({
        code: expired.code,
        platform: 'Microsoft Store',
        title: expired.title,
        redeemUrl: expired.redeemUrl,
      });
    }
    return;
  }

  await writeStorage('pendingMicrosoftRedeemCode', null);

  const input = await pollFor(() => findMicrosoftCodeInput(document), 5_000, 500);
  if (!input) {
    await stashManualRedeemFallback({
      code: resolved.code,
      platform: 'Microsoft Store',
      title: resolved.title,
      redeemUrl: resolved.redeemUrl,
    });
    return;
  }

  const outcome = await runTwoStepCodeSubmit({
    doc: document,
    input,
    code: resolved.code,
    buttonLabels: MICROSOFT_SUBMIT_LABELS,
  });

  if (outcome === 'redeemed') {
    await browser.runtime
      .sendMessage({
        target: 'background',
        action: 'claimConfirmed',
        data: {
          platform: StoreId.Prime,
          title: resolved.title,
          store: 'Microsoft Store',
        },
      })
      .catch(() => undefined);
    await sendRemovePendingCode(resolved.code);
    await browser.runtime
      .sendMessage({ target: 'background', action: 'closeTab' })
      .catch(() => undefined);
  } else {
    await stashManualRedeemFallback({
      code: resolved.code,
      platform: 'Microsoft Store',
      title: resolved.title,
      redeemUrl: resolved.redeemUrl,
    });
  }
}
