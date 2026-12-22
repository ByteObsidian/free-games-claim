import { epicProductKey } from './catalog.ts';
import {
  EPIC_LABELS,
  includesAnyPhrase,
  isConditionalOrderButtonLabel,
  isHardPaidCheckoutButtonLabel,
  matchesExactLabel,
  normalizeStoreText,
} from './labels.ts';

export const EPIC_BUY_CTA_SELECTOR =
  '[data-testid="purchase-cta-button"], button[class*="_sidebarBuyButton_"]';
const EPIC_SIDEBAR_SELECTOR = 'section[class*="_sidebar_"]';
const CHECKOUT_PATH_REGEX = /^\/(?:[a-z]{2}(?:-[A-Za-z]{2,4})?\/)?(?:checkout|purchase)(?:\/|$)/;
const RESUME_MARK_MAX_AGE_MS = 15 * 60_000;
const RESUME_SECURITY_KEY = 'fgc.epic.resumeClaim';
const RESUME_RELOAD_KEY = 'fgc.epic.reloadForButton';

export function isEpicSitePage(pathname: string): boolean {
  return /^\/site(?:\/|$)/.test(pathname);
}

export function readEpicLoginFromDom(doc: Document): boolean | null {
  if (isEpicSitePage(doc.location?.pathname ?? '')) return null;
  const nav = doc.querySelector('egs-navigation');
  if (!nav) return null;
  const attr = nav.getAttribute('isloggedin');
  if (attr === null) return null;
  return attr === 'true';
}

export function isCloudflareChallengePage(doc: Document): boolean {
  if (/^just a moment/i.test(doc.title.trim())) return true;
  return doc.querySelector('.cf_challenge_container, #challenge-form, #challenge-running') !== null;
}

function leafNodeTexts(container: Element): string[] {
  const texts: string[] = [];
  for (const el of container.querySelectorAll('*')) {
    if (el.children.length === 0 && !['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(el.tagName)) {
      const txt = el.textContent?.trim();
      if (txt) texts.push(txt);
    }
  }
  return texts;
}

export type EpicProductPageState =
  | { kind: 'signedOut' }
  | { kind: 'securityCheck' }
  | { kind: 'notFound' }
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'pageError' }
  | { kind: 'gate'; heading: string }
  | { kind: 'owned' }
  | { kind: 'get'; button: HTMLButtonElement }
  | { kind: 'priced' }
  | { kind: 'unknown'; note: string };

export function classifyEpicProductPage(doc: Document): EpicProductPageState {
  const pathname = doc.location?.pathname ?? '';
  if (isEpicSitePage(pathname)) {
    return { kind: 'notFound' };
  }

  const loggedIn = readEpicLoginFromDom(doc);
  if (loggedIn === false) {
    return { kind: 'signedOut' };
  }

  if (isCloudflareChallengePage(doc)) {
    return { kind: 'securityCheck' };
  }

  if (doc.querySelector('[data-testid="content-gate-loading"]')) {
    return { kind: 'loading' };
  }

  const gate = doc.querySelector('section[data-testid="content-gate"]');
  if (gate) {
    const combinedGateText = `${gate.getAttribute('aria-label') ?? ''} ${gate.textContent ?? ''}`;
    if (includesAnyPhrase(EPIC_LABELS.regionGate, combinedGateText)) {
      return { kind: 'unavailable' };
    }
    const candidates = [gate.getAttribute('aria-label') ?? '', ...leafNodeTexts(gate)];
    if (candidates.some((text) => matchesExactLabel(EPIC_LABELS.errorGate, text))) {
      return { kind: 'pageError' };
    }
    const heading =
      gate.querySelector('h1, h2, h3')?.textContent?.trim() ??
      gate.getAttribute('aria-label')?.trim() ??
      'content gate';
    return { kind: 'gate', heading };
  }

  const ctas = [...doc.querySelectorAll<HTMLButtonElement>(EPIC_BUY_CTA_SELECTOR)];
  for (const btn of ctas) {
    const label = btn.textContent ?? '';
    if (matchesExactLabel(EPIC_LABELS.loading, label)) {
      return { kind: 'loading' };
    }
    if (matchesExactLabel(EPIC_LABELS.get, label)) {
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
        return { kind: 'loading' };
      }
      return { kind: 'get', button: btn };
    }
  }
  for (const btn of ctas) {
    const label = btn.textContent ?? '';
    if (matchesExactLabel(EPIC_LABELS.owned, label)) {
      return { kind: 'owned' };
    }
    if (matchesExactLabel(EPIC_LABELS.buyNow, label)) {
      return { kind: 'priced' };
    }
  }

  const sidebar = doc.querySelector(EPIC_SIDEBAR_SELECTOR);
  const sidebarButtons = sidebar
    ? [...sidebar.querySelectorAll('button')]
        .map((b) => (b.textContent ?? '').replace(/[\d$\u20ac\u00a3\u00a5.,]+/g, '').trim())
        .filter(Boolean)
        .slice(0, 4)
    : [];
  const note =
    sidebarButtons.length > 0
      ? `purchase area: ${sidebarButtons.map((s) => `"${s}"`).join(', ')}`
      : 'purchase area: none';
  return { kind: 'unknown', note };
}

export function findDeviceWarningContinueButton(doc: Document): HTMLButtonElement | null {
  for (const dialog of doc.querySelectorAll('[role="dialog"]')) {
    if (!includesAnyPhrase(EPIC_LABELS.deviceUnsupported, dialog.textContent ?? '')) continue;
    for (const btn of dialog.querySelectorAll('button')) {
      if (matchesExactLabel(EPIC_LABELS.continueButton, btn.textContent ?? '')) {
        return btn;
      }
    }
  }
  return null;
}

// Filters to child checkout iframes, or topDoc only when topDoc itself navigated to /checkout or /purchase.
export function checkoutFrameDocs(allRoots: readonly Document[], topDoc: Document): Document[] {
  const childHttpDocs = allRoots.filter((doc) => {
    if (doc === topDoc) return false;
    const proto = doc.location?.protocol ?? '';
    return proto === 'https:' || proto === 'http:';
  });
  const matching = childHttpDocs.filter((doc) =>
    CHECKOUT_PATH_REGEX.test(doc.location?.pathname ?? ''),
  );
  if (matching.length > 0) return matching;
  if (childHttpDocs.length > 0) return childHttpDocs;

  const topProto = topDoc.location?.protocol ?? '';
  if (
    (topProto === 'https:' || topProto === 'http:') &&
    CHECKOUT_PATH_REGEX.test(topDoc.location?.pathname ?? '')
  ) {
    return [topDoc];
  }
  return [];
}

const VALID_CURRENCY_CODES: ReadonlySet<string> = (() => {
  try {
    return new Set(
      (Intl as unknown as { supportedValuesOf?: (k: string) => string[] })
        .supportedValuesOf?.('currency')
        ?.map((c) => c.toUpperCase()) ?? ['USD', 'EUR', 'GBP', 'PLN', 'BRL', 'TRY', 'RUB', 'JPY', 'KRW', 'CAD', 'AUD'],
    );
  } catch {
    return new Set(['USD', 'EUR', 'GBP', 'PLN', 'BRL', 'TRY', 'RUB', 'JPY', 'KRW', 'CAD', 'AUD']);
  }
})();

function extractRenderedLines(root: Element): string {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  const parts: string[] = [];
  let inTextRun = false;

  let node: Node | null = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = (node as Element).tagName;
      if (['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'].includes(tag)) {
        // Skip subtree
        let sibling: Node | null = walker.nextSibling();
        while (!sibling && walker.parentNode() && walker.currentNode !== root) {
          sibling = walker.nextSibling();
        }
        node = sibling;
        inTextRun = false;
        continue;
      }
      if (inTextRun) {
        parts.push('\n');
        inTextRun = false;
      }
    } else if (node.nodeType === Node.TEXT_NODE) {
      const txt = node.nodeValue ?? '';
      if (txt.trim()) {
        parts.push(txt);
        inTextRun = true;
      }
    }
    node = walker.nextNode();
  }
  return parts.join('').trim();
}

const PRICE_NUMBER_REGEX =
  /^\d{1,3}(?:[.,'\u2019 ]\d{3})*(?:[.,]\d{1,2})?$|^\d+(?:[.,]\d{1,2})?$/;

export function classifyPriceCell(rawRest: string): 'free' | 'paid' | null {
  const cleaned = rawRest.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (/^free$/i.test(cleaned)) return 'free';

  const amountMatches = [...cleaned.matchAll(/\d+(?:[.,'\u2019 ]\d+)*/g)];
  if (amountMatches.length !== 1) return null;

  const amountToken = amountMatches[0][0].trim();
  if (!PRICE_NUMBER_REGEX.test(amountToken)) return null;

  const bareNumber = cleaned === amountToken;
  if (!bareNumber) {
    const surrounding = cleaned.replace(amountToken, ' ').trim();
    const withoutSymbols = surrounding.replace(/[\p{Sc}\s+-]/gu, '').trim();
    if (withoutSymbols !== '') {
      // Only a single valid 3-letter ISO currency code is permitted alongside the number
      if (!/^[A-Za-z]{3}$/.test(withoutSymbols) || !VALID_CURRENCY_CODES.has(withoutSymbols.toUpperCase())) {
        return null;
      }
    } else if (!/\p{Sc}/u.test(surrounding) && !/[.,]\d{2}$/.test(amountToken)) {
      return null;
    }
  }

  const digits = amountToken.replace(/\D/g, '');
  if (!digits) return null;
  return /^0+$/.test(digits) ? 'free' : 'paid';
}

export interface CheckoutTotalSummary {
  paidTotal: string | null;
  confirmedZeroTotal: boolean;
}

function findTotalSummaryInDoc(doc: Document): CheckoutTotalSummary {
  let confirmedZeroTotal = false;
  for (const el of doc.querySelectorAll('*')) {
    if (el.children.length > 0) continue;
    if (['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'].includes(el.tagName)) continue;
    const labelText = el.textContent?.trim() ?? '';
    if (!matchesExactLabel(EPIC_LABELS.total, labelText)) continue;

    let container: Element | null = el.parentElement;
    for (let depth = 0; depth < 3 && container; depth++) {
      const fullText = extractRenderedLines(container);
      const rest = fullText
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !matchesExactLabel(EPIC_LABELS.total, line))
        .join(' ')
        .trim();

      if (rest) {
        const verdict = classifyPriceCell(rest);
        if (verdict === 'paid') {
          return { paidTotal: rest, confirmedZeroTotal: false };
        }
        if (verdict === 'free') {
          confirmedZeroTotal = true;
          break;
        }
      }
      container = container.parentElement;
    }
  }
  return { paidTotal: null, confirmedZeroTotal };
}

function sanitizeDiagnosticButtonLabel(raw: string): string {
  return raw
    .replace(/[\d$\u20ac\u00a3\u00a5\u20b9.,]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

export type CheckoutOrderReading =
  | {
      kind: 'free';
      button: HTMLButtonElement;
      label: string;
      via: 'freeOrder' | 'conditionalOrder';
    }
  | {
      kind: 'notYet';
      paidLabel: string | null;
      paidTotal: string | null;
      hasAnyButton: boolean;
      confirmedZeroTotal: boolean;
      buttonLabels: string[];
    };

export function evaluateCheckoutOrder(checkoutDocs: readonly Document[]): CheckoutOrderReading {
  let hardPaidLabel: string | null = null;
  let firstConditionalLabel: string | null = null;
  let conditionalButton: HTMLButtonElement | null = null;
  let paidTotal: string | null = null;
  let confirmedZeroTotal = false;
  let hasAnyButton = false;
  const seenLabels = new Set<string>();

  for (const doc of checkoutDocs) {
    for (const btn of doc.querySelectorAll('button')) {
      const rawText = btn.textContent ?? '';
      const txt = normalizeStoreText(rawText);
      if (txt && !btn.hasAttribute('aria-haspopup')) {
        hasAnyButton = true;
        const cleanLabel = sanitizeDiagnosticButtonLabel(rawText);
        if (cleanLabel && seenLabels.size < 4) seenLabels.add(cleanLabel);
      }
      if (!hardPaidLabel && isHardPaidCheckoutButtonLabel(txt)) {
        hardPaidLabel = txt;
      } else if (isConditionalOrderButtonLabel(txt)) {
        if (!firstConditionalLabel) firstConditionalLabel = txt;
        if (!btn.disabled && !conditionalButton) {
          conditionalButton = btn;
        }
      }
    }

    const totalSummary = findTotalSummaryInDoc(doc);
    if (!paidTotal && totalSummary.paidTotal !== null) {
      paidTotal = totalSummary.paidTotal;
    }
    if (totalSummary.confirmedZeroTotal) {
      confirmedZeroTotal = true;
    }
  }

  const buttonLabels = [...seenLabels];

  if (hardPaidLabel !== null || paidTotal !== null) {
    return {
      kind: 'notYet',
      paidLabel: hardPaidLabel ?? firstConditionalLabel,
      paidTotal,
      hasAnyButton,
      confirmedZeroTotal: paidTotal === null && confirmedZeroTotal,
      buttonLabels,
    };
  }

  for (const doc of checkoutDocs) {
    for (const btn of doc.querySelectorAll('button')) {
      if (btn.disabled) continue;
      const label = btn.textContent?.trim() ?? '';
      if (matchesExactLabel(EPIC_LABELS.freeOrder, label)) {
        return { kind: 'free', button: btn, label, via: 'freeOrder' };
      }
    }
  }

  // Conditional buttons (e.g. "Place Order") are ONLY allowed with an explicit zero Total row.
  if (conditionalButton && confirmedZeroTotal) {
    return {
      kind: 'free',
      button: conditionalButton,
      label: conditionalButton.textContent?.trim() ?? '',
      via: 'conditionalOrder',
    };
  }

  if (firstConditionalLabel !== null && !confirmedZeroTotal) {
    return {
      kind: 'notYet',
      paidLabel: firstConditionalLabel,
      paidTotal: null,
      hasAnyButton,
      confirmedZeroTotal: false,
      buttonLabels,
    };
  }

  return {
    kind: 'notYet',
    paidLabel: null,
    paidTotal: null,
    hasAnyButton,
    confirmedZeroTotal,
    buttonLabels,
  };
}

export function confirmStillFreeBeforeClick(
  checkoutDocs: readonly Document[],
  button: HTMLButtonElement,
): boolean {
  if (!button.isConnected || button.disabled) return false;
  if (!checkoutDocs.includes(button.ownerDocument)) return false;
  const label = button.textContent ?? '';
  if (
    !matchesExactLabel(EPIC_LABELS.freeOrder, label) &&
    !isConditionalOrderButtonLabel(label)
  ) {
    return false;
  }
  return evaluateCheckoutOrder(checkoutDocs).kind === 'free';
}

export type UnsafeCheckoutReason = 'paid-button' | 'paid-total' | 'unverified-order-button';

export function findUnsafePostClickCheckoutReason(
  checkoutDocs: readonly Document[],
): UnsafeCheckoutReason | null {
  let confirmedZeroTotal = false;
  let hasEnabledConditionalOrder = false;

  for (const doc of checkoutDocs) {
    for (const btn of doc.querySelectorAll('button')) {
      const txt = btn.textContent ?? '';
      if (isHardPaidCheckoutButtonLabel(txt)) {
        return 'paid-button';
      }
      if (!btn.disabled && isConditionalOrderButtonLabel(txt)) {
        hasEnabledConditionalOrder = true;
      }
    }
    const totalSummary = findTotalSummaryInDoc(doc);
    if (totalSummary.paidTotal !== null) {
      return 'paid-total';
    }
    if (totalSummary.confirmedZeroTotal) {
      confirmedZeroTotal = true;
    }
  }

  if (hasEnabledConditionalOrder && !confirmedZeroTotal) {
    return 'unverified-order-button';
  }
  return null;
}

export function hasAnyPaidCheckoutButton(checkoutDocs: readonly Document[]): boolean {
  return findUnsafePostClickCheckoutReason(checkoutDocs) !== null;
}

export function summarizeCheckoutDom(
  topDoc: Document,
  allRoots: readonly Document[],
  checkoutDocs: readonly Document[],
): {
  path: string;
  frameCount: number;
  blockedFrameCount: number;
  blockedHosts: string[];
  dialogCount: number;
  checkoutDocCount: number;
} {
  const seenFrames = new Set<HTMLIFrameElement>();
  const blockedHosts = new Set<string>();
  let blockedFrameCount = 0;

  const inspectRoot = (root: Document | ShadowRoot) => {
    for (const frame of root.querySelectorAll('iframe')) {
      if (seenFrames.has(frame)) continue;
      seenFrames.add(frame);
      let accessible = false;
      try {
        accessible = frame.contentDocument !== null;
      } catch {
        accessible = false;
      }
      if (!accessible) {
        blockedFrameCount++;
        const rawSrc = frame.getAttribute('src') ?? '';
        if (rawSrc && !/^about:/i.test(rawSrc)) {
          try {
            const host = new URL(rawSrc, topDoc.location?.href || 'https://store.epicgames.com/').hostname;
            if (host && blockedHosts.size < 3) blockedHosts.add(host);
          } catch {
            // Ignore malformed iframe src
          }
        }
      }
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) inspectRoot(el.shadowRoot);
    }
  };

  for (const root of allRoots) {
    inspectRoot(root);
  }

  return {
    path: (topDoc.location?.pathname ?? '').slice(0, 80) || '/',
    frameCount: seenFrames.size,
    blockedFrameCount,
    blockedHosts: [...blockedHosts],
    dialogCount: topDoc.querySelectorAll('[role="dialog"]').length,
    checkoutDocCount: checkoutDocs.length,
  };
}

export function findEuConsentButton(checkoutDocs: readonly Document[]): HTMLButtonElement | null {
  for (const doc of checkoutDocs) {
    for (const btn of doc.querySelectorAll('button')) {
      if (!btn.disabled && matchesExactLabel(EPIC_LABELS.consent, btn.textContent ?? '')) {
        return btn;
      }
    }
  }
  return null;
}

export function countOwnedCtaButtons(doc: Document): number {
  return [...doc.querySelectorAll<HTMLButtonElement>(EPIC_BUY_CTA_SELECTOR)].filter((btn) =>
    matchesExactLabel(EPIC_LABELS.owned, btn.textContent ?? ''),
  ).length;
}

// Uses body.innerText (NOT textContent) so script-embedded translation bundles never trigger false positives.
export function detectEpicPurchaseComplete(
  topDoc: Document,
  allRoots: readonly Document[],
  ownedBeforeGet: number,
): string | null {
  for (const root of allRoots) {
    const visibleBodyText = root.body?.innerText ?? '';
    if (includesAnyPhrase(EPIC_LABELS.donePhrases, visibleBodyText)) {
      return 'confirmed';
    }
    if (
      root.querySelector(
        '#launcher-onboard-install-prompt-title, #launcher-onboard-rewards-intro-title, #launcher-onboard-install-retry-title',
      )
    ) {
      return 'launcher-prompt';
    }
  }
  if (countOwnedCtaButtons(topDoc) > ownedBeforeGet) {
    return 'in-library';
  }
  return null;
}

export function isHCaptchaVisible(allRoots: readonly Document[]): boolean {
  for (const root of allRoots) {
    for (const frame of root.querySelectorAll<HTMLIFrameElement>('iframe[src*="hcaptcha.com"]')) {
      const rect = frame.getBoundingClientRect();
      const view = frame.ownerDocument.defaultView;
      const hidden = view ? view.getComputedStyle(frame).visibility === 'hidden' : false;
      if (rect.width > 0 && rect.height > 0 && !hidden) {
        return true;
      }
    }
  }
  return false;
}

const NOTICE_BANNER_ID = 'fgc-user-action-banner';

export function showActionBanner(doc: Document, message: string, tabPrefix: string): () => void {
  const originalTitle = doc.title;
  doc.title = `${tabPrefix}: ${originalTitle}`;

  let banner = doc.getElementById(NOTICE_BANNER_ID);
  if (!banner) {
    banner = doc.createElement('div');
    banner.id = NOTICE_BANNER_ID;
    banner.style.cssText = [
      'position:fixed',
      'top:10px',
      'left:50%',
      'transform:translateX(-50%)',
      'z-index:2147483647',
      'padding:8px 16px',
      'border-radius:999px',
      'background:#111827',
      'color:#ecfdf5',
      'border:1px solid #10b981',
      'box-shadow:0 8px 24px rgba(0,0,0,0.45)',
      'font:600 13px/1.4 system-ui,-apple-system,sans-serif',
    ].join(';');
    doc.body?.appendChild(banner);
  }
  banner.textContent = message;

  return () => {
    doc.getElementById(NOTICE_BANNER_ID)?.remove();
    if (doc.title.startsWith(`${tabPrefix}: `)) {
      doc.title = originalTitle;
    }
  };
}

function saveOneShotMark(storageKey: string, url: string, at: number = Date.now()): boolean {
  const key = epicProductKey(url);
  if (!key) return false;
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ key, at }));
    return true;
  } catch {
    return false;
  }
}

function consumeOneShotMark(storageKey: string, url: string, now: number = Date.now()): number | null {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return null;
    sessionStorage.removeItem(storageKey);
    const parsed = JSON.parse(raw) as { key?: string; at?: number };
    const currentKey = epicProductKey(url);
    if (!currentKey || parsed.key !== currentKey || typeof parsed.at !== 'number') return null;
    if (now - parsed.at > RESUME_MARK_MAX_AGE_MS) return null;
    return parsed.at;
  } catch {
    return null;
  }
}

export const saveSecurityResumeMark = (url: string, at?: number) =>
  saveOneShotMark(RESUME_SECURITY_KEY, url, at);
export const consumeSecurityResumeMark = (url: string, now?: number) =>
  consumeOneShotMark(RESUME_SECURITY_KEY, url, now);
export const saveButtonReloadMark = (url: string, at?: number) =>
  saveOneShotMark(RESUME_RELOAD_KEY, url, at);
export const consumeButtonReloadMark = (url: string, now?: number) =>
  consumeOneShotMark(RESUME_RELOAD_KEY, url, now);
