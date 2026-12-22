import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import {
  collectSameOriginFrames,
  dispatchUserClick,
  pollFor,
  randomBetween,
  runOncePerPage,
  sleep,
} from '@/src/core/dom.ts';
import { StoreId, type RuntimeMessage } from '@/src/core/models.ts';
import {
  checkoutFrameDocs,
  classifyEpicProductPage,
  confirmStillFreeBeforeClick,
  consumeButtonReloadMark,
  consumeSecurityResumeMark,
  countOwnedCtaButtons,
  detectEpicPurchaseComplete,
  evaluateCheckoutOrder,
  findDeviceWarningContinueButton,
  findEuConsentButton,
  findUnsafePostClickCheckoutReason,
  isHCaptchaVisible,
  readEpicLoginFromDom,
  saveButtonReloadMark,
  saveSecurityResumeMark,
  showActionBanner,
  summarizeCheckoutDom,
  type CheckoutOrderReading,
  type EpicProductPageState,
} from '@/src/stores/epic/checkout.ts';
import {
  isConditionalOrderButtonLabel,
  isHardPaidCheckoutButtonLabel,
} from '@/src/stores/epic/labels.ts';

const INITIAL_BUTTON_WAIT_MS = 15_000;
const EXTENDED_LOADING_WAIT_MS = 45_000;
const USER_GATE_WAIT_MS = 10 * 60_000;
const CHECKOUT_DEADLINE_MS = 120_000;
const POST_CLICK_EXTENSION_MS = 45_000;
const GET_RETRY_AFTER_MS = 12_000;
const STALLED_TAB_MS = 30_000;

export default defineContentScript({
  matches: ['https://store.epicgames.com/*', 'https://www.epicgames.com/store/*'],
  runAt: 'document_idle',
  main() {
    if (!runOncePerPage('_fgcEpicContentLoaded')) return;

    // Record user login passively whenever an Epic store page loads
    void (async () => {
      const state = await pollFor(() => {
        const s = readEpicLoginFromDom(document);
        return s !== null ? { value: s } : null;
      }, 5_000);
      if (state) {
        await browser.runtime
          .sendMessage({
            target: 'background',
            action: 'recordLogin',
            data: { platform: StoreId.Epic, loggedIn: state.value },
          })
          .catch(() => undefined);
      }
    })();

    const securitySince = consumeSecurityResumeMark(location.href);
    const reloadedAt = consumeButtonReloadMark(location.href);
    if (securitySince !== null || reloadedAt !== null) {
      void claimEpicOffer({
        resumedSecuritySince: securitySince,
        wasReloadedForButton: reloadedAt !== null,
      });
    }

    browser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as RuntimeMessage | undefined;
      if (!msg || msg.target !== 'content' || msg.action !== 'claimGames') return undefined;
      void claimEpicOffer({
        mobilePlatform: msg.data?.mobilePlatform,
        resumedSecuritySince: null,
        wasReloadedForButton: false,
      });
      return Promise.resolve(true);
    });
  },
});

async function sendBg(message: RuntimeMessage): Promise<void> {
  await browser.runtime.sendMessage(message).catch(() => undefined);
}

async function waitForProductPageReady(
  wasReloaded: boolean,
): Promise<EpicProductPageState> {
  let deadline = Date.now() + (wasReloaded ? EXTENDED_LOADING_WAIT_MS : INITIAL_BUTTON_WAIT_MS);
  let extended = wasReloaded;
  let lastState = classifyEpicProductPage(document);

  while (Date.now() < deadline) {
    lastState = classifyEpicProductPage(document);
    if (lastState.kind === 'loading' && !extended) {
      extended = true;
      deadline = Date.now() + EXTENDED_LOADING_WAIT_MS;
    }
    if (lastState.kind !== 'unknown' && lastState.kind !== 'loading') {
      return lastState;
    }
    await sleep(500);
  }
  return classifyEpicProductPage(document);
}

async function waitOutUserGateOrSecurity(
  initialState: 'gate' | 'securityCheck',
  resumedSince: number | null,
): Promise<EpicProductPageState> {
  const startedAt = resumedSince ?? Date.now();
  const deadline = startedAt + USER_GATE_WAIT_MS;

  if (initialState === 'securityCheck') {
    saveSecurityResumeMark(location.href, startedAt);
  }

  if (resumedSince === null) {
    await sendBg({
      target: 'background',
      action: 'epicClaimError',
      data: {
        problem: 'action',
        detail:
          initialState === 'securityCheck'
            ? 'Epic displayed a security verification challenge'
            : 'Epic requires age or content confirmation on the product page',
      },
    });
    await sendBg({ target: 'background', action: 'bringTabToFront' });
  }

  const removeBanner = showActionBanner(
    document,
    'Free Games Claim: complete the prompt on this page and claiming will continue automatically.',
    'Action needed',
  );

  try {
    while (Date.now() < deadline) {
      await sleep(1_000);
      const state = classifyEpicProductPage(document);
      if (state.kind === 'securityCheck') {
        saveSecurityResumeMark(location.href, startedAt);
        continue;
      }
      if (state.kind !== 'gate' && state.kind !== 'loading') {
        return state;
      }
    }
    return classifyEpicProductPage(document);
  } finally {
    removeBanner();
  }
}

async function claimEpicOffer(opts: {
  mobilePlatform?: 'android' | 'ios';
  resumedSecuritySince: number | null;
  wasReloadedForButton: boolean;
}): Promise<void> {
  try {
    let state = await waitForProductPageReady(opts.wasReloadedForButton);

    if (
      (state.kind === 'unknown' || state.kind === 'pageError') &&
      !opts.wasReloadedForButton &&
      opts.resumedSecuritySince === null
    ) {
      if (saveButtonReloadMark(location.href)) {
        location.reload();
        await sleep(30_000);
      }
    }

    if (state.kind === 'gate' || state.kind === 'securityCheck') {
      state = await waitOutUserGateOrSecurity(state.kind, opts.resumedSecuritySince);
    }

    // Pre-click settle re-read guard
    if (state.kind === 'get') {
      await sleep(randomBetween(120, 450));
      state = classifyEpicProductPage(document);
      if (state.kind === 'gate' || state.kind === 'securityCheck') {
        state = await waitOutUserGateOrSecurity(state.kind, null);
      }
    }

    switch (state.kind) {
      case 'signedOut':
        await sendBg({ target: 'background', action: 'epicClaimSignedOut' });
        return;

      case 'notFound':
        await sendBg({
          target: 'background',
          action: 'epicClaimNoProductPage',
          data: { url: location.href },
        });
        return;

      case 'unavailable':
        await sendBg({
          target: 'background',
          action: 'epicClaimUnavailable',
          data: { url: location.href },
        });
        return;

      case 'pageError':
        await sendBg({
          target: 'background',
          action: 'epicClaimPageError',
          data: { url: location.href },
        });
        return;

      case 'priced':
        await sendBg({
          target: 'background',
          action: 'epicClaimPriced',
          data: { url: location.href },
        });
        return;

      case 'owned':
        await sendBg({
          target: 'background',
          action: 'epicClaimed',
          data: { url: location.href, note: 'already-in-library' },
        });
        return;

      case 'gate':
      case 'securityCheck':
        return;

      case 'loading':
      case 'unknown':
        // iOS giveaways are EU-only, so missing Get outside EU is expected
        if (opts.mobilePlatform === 'ios') return;
        await sendBg({
          target: 'background',
          action: 'epicClaimError',
          data: {
            problem: 'changed',
            detail:
              state.kind === 'unknown'
                ? `Could not locate Get button (${state.note})`
                : 'Product page stayed in loading state',
          },
        });
        return;

      case 'get':
        break;
    }

    const ownedCountBeforeGet = countOwnedCtaButtons(document);
    await sendBg({ target: 'background', action: 'epicCheckoutStarted' });
    dispatchUserClick(state.button);
    await runEpicCheckoutLoop(ownedCountBeforeGet);
  } finally {
    await sendBg({ target: 'background', action: 'closeTab' });
  }
}

function formatCheckoutTimeoutContext(
  allRoots: readonly Document[],
  checkoutDocs: readonly Document[],
  freeOrderClicked: boolean,
  lastReading: CheckoutOrderReading,
): string {
  const dom = summarizeCheckoutDom(document, allRoots, checkoutDocs);
  const parts = [
    `path=${dom.path}`,
    `checkoutDocs=${dom.checkoutDocCount}`,
    `frames=${dom.frameCount}`,
  ];
  if (dom.blockedFrameCount > 0) {
    parts.push(`blocked=${dom.blockedFrameCount}`);
  }
  if (dom.blockedHosts.length > 0) {
    parts.push(`hosts=${dom.blockedHosts.join(',')}`);
  }
  if (dom.dialogCount > 0) {
    parts.push(`dialogs=${dom.dialogCount}`);
  }
  parts.push(`freeClicked=${freeOrderClicked}`);
  if (lastReading.kind === 'notYet') {
    if (lastReading.confirmedZeroTotal) parts.push('zeroTotal=true');
    if (lastReading.buttonLabels.length > 0) {
      parts.push(`btns=${lastReading.buttonLabels.join('|')}`);
    }
  }
  return parts.join(', ');
}

async function runEpicCheckoutLoop(ownedBeforeGet: number): Promise<void> {
  const getClickedAt = Date.now();
  let deadline = getClickedAt + CHECKOUT_DEADLINE_MS;
  let freeOrderClicked = false;
  let sawAnyCheckoutDoc = false;
  let retriedGetClick = false;
  let deviceWarningClicked = false;
  let stalledTabForegrounded = false;
  let captchaAnnounced = false;
  let removeCaptchaBanner: (() => void) | null = null;
  const clickedSteps = new Set<'freeOrder' | 'consent'>();
  let lastReading: CheckoutOrderReading = {
    kind: 'notYet',
    paidLabel: null,
    paidTotal: null,
    hasAnyButton: false,
    confirmedZeroTotal: false,
    buttonLabels: [],
  };

  try {
    while (Date.now() < deadline) {
      await sleep(250);

      if (
        !stalledTabForegrounded &&
        document.visibilityState === 'hidden' &&
        Date.now() - getClickedAt >= STALLED_TAB_MS
      ) {
        stalledTabForegrounded = true;
        await sendBg({ target: 'background', action: 'showStalledCheckout' });
      }

      const deviceContinue = findDeviceWarningContinueButton(document);
      if (deviceContinue) {
        deviceWarningClicked = true;
        dispatchUserClick(deviceContinue);
        await sleep(500);
        continue;
      }

      const frameDocs = collectSameOriginFrames(document);
      const allRoots = [...frameDocs, document];

      const doneReason = detectEpicPurchaseComplete(document, allRoots, ownedBeforeGet);
      if (doneReason) {
        await sendBg({
          target: 'background',
          action: 'epicClaimed',
          data: { url: location.href, note: doneReason },
        });
        await sendBg({
          target: 'background',
          action: 'claimConfirmed',
          data: { platform: StoreId.Epic },
        });
        return;
      }

      if (isHCaptchaVisible(allRoots)) {
        if (!captchaAnnounced) {
          captchaAnnounced = true;
          deadline = Math.max(deadline, Date.now() + USER_GATE_WAIT_MS);
          removeCaptchaBanner = showActionBanner(
            document,
            'Free Games Claim: solve the captcha and the order will finish automatically.',
            'Captcha',
          );
          await sendBg({
            target: 'background',
            action: 'epicClaimError',
            data: { problem: 'captcha', detail: 'Epic checkout requires hCaptcha verification' },
          });
          await sendBg({ target: 'background', action: 'bringTabToFront' });
        }
        continue;
      } else if (removeCaptchaBanner) {
        removeCaptchaBanner();
        removeCaptchaBanner = null;
        await sleep(3_000);
        clickedSteps.clear();
        continue;
      }

      const checkoutDocs = checkoutFrameDocs(allRoots, document);
      if (checkoutDocs.length === 0) {
        if (readEpicLoginFromDom(document) === false) {
          await sendBg({ target: 'background', action: 'epicClaimSignedOut' });
          return;
        }
        if (
          !retriedGetClick &&
          !freeOrderClicked &&
          !sawAnyCheckoutDoc &&
          !deviceWarningClicked &&
          Date.now() - getClickedAt >= GET_RETRY_AFTER_MS &&
          document.querySelectorAll(
            '[role="dialog"], iframe[src*="checkout"], iframe[src*="purchase"], iframe[src*="payment"]',
          ).length === 0
        ) {
          const retryState = classifyEpicProductPage(document);
          if (retryState.kind === 'get') {
            retriedGetClick = true;
            dispatchUserClick(retryState.button);
          }
        }
        continue;
      }

      sawAnyCheckoutDoc = true;

      if (!freeOrderClicked) {
        const reading = evaluateCheckoutOrder(checkoutDocs);
        lastReading = reading;
        if (reading.kind === 'free' && !clickedSteps.has('freeOrder')) {
          await sleep(randomBetween(200, 400));
          const freshCheckout = checkoutFrameDocs(
            [...collectSameOriginFrames(document), document],
            document,
          );
          if (confirmStillFreeBeforeClick(freshCheckout, reading.button)) {
            clickedSteps.add('freeOrder');
            freeOrderClicked = true;
            deadline = Math.max(deadline, Date.now() + POST_CLICK_EXTENSION_MS);
            dispatchUserClick(reading.button);
            await sleep(randomBetween(800, 1200));
          }
        }
      } else {
        // Post-click zero-price safety guard: immediately abort if paid total, hard-paid button,
        // or enabled conditional order button without a confirmed zero total appears.
        const unsafeReason = findUnsafePostClickCheckoutReason(checkoutDocs);
        if (unsafeReason) {
          await sendBg({
            target: 'background',
            action: 'epicClaimError',
            data: {
              problem: 'notFree',
              detail: `Checkout became unsafe (${unsafeReason}) after free order click; aborted safely`,
            },
          });
          return;
        }

        if (!clickedSteps.has('consent')) {
          const consentBtn = findEuConsentButton(checkoutDocs);
          if (consentBtn && !findUnsafePostClickCheckoutReason(checkoutDocs)) {
            clickedSteps.add('consent');
            deadline = Math.max(deadline, Date.now() + POST_CLICK_EXTENSION_MS);
            dispatchUserClick(consentBtn);
            await sleep(randomBetween(800, 1200));
          }
        }
      }
    }

    const finalFrames = collectSameOriginFrames(document);
    const finalRoots = [...finalFrames, document];
    const finalCheckoutDocs = checkoutFrameDocs(finalRoots, document);
    const context = formatCheckoutTimeoutContext(
      finalRoots,
      finalCheckoutDocs,
      freeOrderClicked,
      lastReading,
    );

    // Deadline classification
    if (captchaAnnounced) {
      await sendBg({
        target: 'background',
        action: 'epicClaimError',
        data: { problem: 'captcha', detail: 'Captcha remained unsolved before timeout' },
      });
    } else if (!freeOrderClicked && lastReading.kind === 'notYet' && lastReading.paidTotal !== null) {
      await sendBg({
        target: 'background',
        action: 'epicClaimError',
        data: {
          problem: 'notFree',
          detail: `Epic checkout displayed a non-zero order total; no order was placed (${context})`,
        },
      });
    } else if (
      !freeOrderClicked &&
      lastReading.kind === 'notYet' &&
      lastReading.paidLabel !== null &&
      isHardPaidCheckoutButtonLabel(lastReading.paidLabel)
    ) {
      await sendBg({
        target: 'background',
        action: 'epicClaimError',
        data: {
          problem: 'notFree',
          detail: `Epic checkout showed "${lastReading.paidLabel}" button; order skipped for safety (${context})`,
        },
      });
    } else if (
      !freeOrderClicked &&
      lastReading.kind === 'notYet' &&
      lastReading.paidLabel !== null &&
      isConditionalOrderButtonLabel(lastReading.paidLabel)
    ) {
      await sendBg({
        target: 'background',
        action: 'epicClaimError',
        data: {
          problem: 'unfinished',
          detail: `Epic checkout showed "${lastReading.paidLabel}" without a confirmed zero total; skipped for safety (${context})`,
        },
      });
    } else if (
      !freeOrderClicked &&
      lastReading.kind === 'notYet' &&
      lastReading.paidLabel === null &&
      lastReading.hasAnyButton
    ) {
      await sendBg({
        target: 'background',
        action: 'epicClaimError',
        data: {
          problem: 'changed',
          detail: `Epic checkout drew unrecognized action buttons; order skipped for safety (${context})`,
        },
      });
    } else {
      await sendBg({
        target: 'background',
        action: 'epicClaimError',
        data: {
          problem: 'unfinished',
          detail: `Epic checkout timed out before confirmation (${context})`,
        },
      });
    }
  } finally {
    removeCaptchaBanner?.();
  }
}
