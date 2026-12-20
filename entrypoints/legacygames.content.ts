import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { runOncePerPage } from '@/src/core/dom.ts';
import { StoreId } from '@/src/core/models.ts';
import { mutateStorage, readStorage } from '@/src/core/storage.ts';
import {
  readRedeemHandoffParams,
  sendAddPendingCode,
  sendRemovePendingCode,
  stashManualRedeemFallback,
} from '@/src/stores/redeemers/handoff.ts';
import {
  evaluateLegacyLandingPage,
  LEGACY_SUBMISSION_MAX_AGE_MS,
  locateLegacyPromoForm,
  matchLegacyPendingSubmission,
  normalizeLegacyEmail,
  populateLegacyPromoForm,
} from '@/src/stores/redeemers/legacy.ts';

export default defineContentScript({
  registration: 'runtime',
  matches: [
    'https://promo.legacygames.com/*',
    'https://legacygames.com/amazon-luna-x-legacy-games-*',
  ],
  runAt: 'document_idle',
  main() {
    if (!runOncePerPage('_fgcLegacyGamesLoaded')) return;

    const handoff = readRedeemHandoffParams(location.search, 'Legacy Games title');
    if (handoff) {
      void submitLegacyPromo(handoff.code, handoff.title, location.href);
      return;
    }

    void checkPostRedirectOutcome();
  },
});

async function submitLegacyPromo(
  code: string,
  title: string,
  redeemUrl: string,
): Promise<void> {
  const fields = locateLegacyPromoForm(document);
  if (!fields) {
    await stashManualRedeemFallback({
      code,
      platform: 'Legacy Games',
      title,
      redeemUrl,
    });
    return;
  }

  const rawEmail = (await readStorage('primeGamingLegacyEmail', '')) ?? '';
  const validEmail = normalizeLegacyEmail(rawEmail);
  populateLegacyPromoForm(fields, code, validEmail);

  if (!validEmail || !fields.form.checkValidity()) {
    // Code is pre-filled in visible tab so user can enter email if left blank
    await stashManualRedeemFallback({
      code,
      platform: 'Legacy Games',
      title,
      redeemUrl,
    });
    return;
  }

  await sendAddPendingCode({
    code,
    platform: 'Legacy Games',
    title,
    redeemUrl,
    addedAt: new Date().toISOString(),
  });

  const now = Date.now();
  await mutateStorage('pendingLegacyRedeemSubmissions', [], (list) => {
    const fresh = (Array.isArray(list) ? list : []).filter(
      (s) => now - s.submittedAt <= LEGACY_SUBMISSION_MAX_AGE_MS,
    );
    return [...fresh, { code, title, redeemUrl, submittedAt: now }];
  });

  fields.form.requestSubmit();
}

async function checkPostRedirectOutcome(): Promise<void> {
  const submissions = (await readStorage('pendingLegacyRedeemSubmissions', [])) ?? [];
  const matched = matchLegacyPendingSubmission(submissions, location.href);
  if (!matched) return;

  const outcome = evaluateLegacyLandingPage(location.href, document);
  if (outcome.status === 'unconfirmed') return;

  await mutateStorage('pendingLegacyRedeemSubmissions', [], (list) =>
    (Array.isArray(list) ? list : []).filter((s) => s.code !== matched.code),
  );

  if (outcome.status === 'redeemed') {
    await browser.runtime
      .sendMessage({
        target: 'background',
        action: 'claimConfirmed',
        data: {
          platform: StoreId.Prime,
          title: matched.title,
          store: 'Legacy Games',
        },
      })
      .catch(() => undefined);
    await sendRemovePendingCode(matched.code);
    await browser.runtime
      .sendMessage({ target: 'background', action: 'closeTab' })
      .catch(() => undefined);
  } else {
    await stashManualRedeemFallback({
      code: matched.code,
      platform: 'Legacy Games',
      title: matched.title,
      redeemUrl: matched.redeemUrl,
      detail: outcome.detail,
    });
  }
}
