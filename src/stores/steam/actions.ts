import type { PendingCodeReason } from '@/src/core/models.ts';

const AGE_CHECK_URL_REGEX = /^\/agecheck\/(app|sub|bundle)\/(\d+)/;
const ITEM_PATH_REGEX = /^\/(?:agecheck\/)?(app|sub|bundle)\/(\d+)/;
const ADD_TO_CART_HREF_REGEX = /^javascript:\s*addToCart\(\s*(\d+)\s*\)\s*;?\s*$/i;
const AGE_MARK_KEY = 'fgc.steam.ageCheck';
const AGE_MARK_TTL_MS = 2 * 60_000;

export function isSteamAgeGateUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === 'https://store.steampowered.com' &&
      AGE_CHECK_URL_REGEX.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function steamItemKeyFromUrl(url: string): string | null {
  try {
    const match = new URL(url).pathname.match(ITEM_PATH_REGEX);
    return match ? `${match[1]}/${match[2]}` : null;
  } catch {
    return null;
  }
}

export function saveSteamAgeGateMark(url: string, at: number = Date.now()): boolean {
  const item = steamItemKeyFromUrl(url);
  if (!item) return false;
  try {
    sessionStorage.setItem(AGE_MARK_KEY, JSON.stringify({ item, at }));
    return true;
  } catch {
    return false;
  }
}

export function consumeSteamAgeGateMark(url: string, now: number = Date.now()): boolean {
  try {
    const raw = sessionStorage.getItem(AGE_MARK_KEY);
    if (!raw) return false;
    sessionStorage.removeItem(AGE_MARK_KEY);
    const parsed = JSON.parse(raw) as { item?: string; at?: number };
    const current = steamItemKeyFromUrl(url);
    return Boolean(
      current &&
        parsed.item === current &&
        typeof parsed.at === 'number' &&
        now - parsed.at <= AGE_MARK_TTL_MS,
    );
  } catch {
    return false;
  }
}

export function extractFreeSubIdFromProductDom(doc: Document): {
  kind: 'found';
  subId: number;
} | {
  kind: 'no-free-offer';
} | {
  kind: 'changed';
  detail: string;
} {
  const boxes = [...doc.querySelectorAll('div.game_area_purchase_game')];
  for (const box of boxes) {
    const pct = box
      .querySelector('div.game_purchase_action_bg div.discount_pct')
      ?.textContent?.trim();
    if (pct !== '-100%') continue;

    const anchor = box.querySelector('div.btn_addtocart a');
    const href = anchor?.getAttribute('href')?.trim() ?? '';
    const match = href.match(ADD_TO_CART_HREF_REGEX);
    if (!match) {
      return { kind: 'changed', detail: 'Steam -100% Add to Account link changed format' };
    }
    return { kind: 'found', subId: Number(match[1]) };
  }
  return { kind: 'no-free-offer' };
}

// Self-contained MAIN-world script: must reference ZERO external imports/closures.
export function executeSteamAgeCheckMainWorld(): 'sent' | 'no-form' {
  const button = document.querySelector<HTMLElement>('#view_product_page_btn');
  if (!button) return 'no-form';

  const day = document.querySelector<HTMLSelectElement>('#ageDay');
  if (day && day.options.length > 0) {
    const opt = [...day.options].find((o) => o.value === '1') ?? day.options[0];
    day.value = opt.value;
    day.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const month = document.querySelector<HTMLSelectElement>('#ageMonth');
  if (month && month.options.length > 0) {
    month.value = month.options[0].value;
    month.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const year = document.querySelector<HTMLSelectElement>('#ageYear');
  if (year && year.options.length > 0) {
    const opt1990 = [...year.options].find((o) => o.value === '1990');
    const earliest = [...year.options].sort((a, b) => Number(a.value) - Number(b.value))[0];
    year.value = (opt1990 ?? earliest).value;
    year.dispatchEvent(new Event('change', { bubbles: true }));
  }

  button.click();
  return 'sent';
}

// Self-contained MAIN-world script: enforces https://store.steampowered.com/freelicense/ zero-cost safety guard!
export async function executeSteamFreeLicenseMainWorld(
  subId: number,
): Promise<'sent' | 'signed-out' | 'no-form' | 'failed'> {
  const form = document.querySelector<HTMLFormElement>(`form[name="add_to_cart_${subId}"]`);
  const rawAction = form?.getAttribute('action');
  if (!form || !rawAction) return 'no-form';

  let resolved: URL;
  try {
    resolved = new URL(rawAction, document.baseURI);
  } catch {
    return 'no-form';
  }

  // Zero-cost safety guard: reject paid /cart/ forms
  if (
    resolved.origin !== 'https://store.steampowered.com' ||
    !resolved.pathname.startsWith('/freelicense/')
  ) {
    return 'no-form';
  }

  const body = new URLSearchParams();
  for (const [key, val] of new FormData(form).entries()) {
    if (typeof val === 'string') {
      body.append(key, val);
    }
  }

  try {
    const res = await fetch(resolved.href, {
      method: 'POST',
      body,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(30_000),
    });
    if (res.redirected && new URL(res.url).pathname.startsWith('/login')) {
      return 'signed-out';
    }
    return res.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

// Self-contained MAIN-world script for /account/registerkey
export function executeSteamRegisterKeyMainWorld(): boolean {
  const ssa = document.getElementById('accept_ssa') as HTMLInputElement | null;
  const registerFn = (window as unknown as { RegisterProductKey?: () => void }).RegisterProductKey;
  if (!ssa || typeof registerFn !== 'function') return false;
  ssa.checked = true;
  registerFn();
  return true;
}

export type SteamKeyOutcome =
  | 'activated'
  | 'owned'
  | 'used'
  | 'invalid'
  | 'rate-limited'
  | 'region'
  | 'needs-base-game'
  | 'signed-out'
  | 'failed';

const KEY_ERROR_RULES: ReadonlyArray<[RegExp, SteamKeyOutcome]> = [
  [/already owns/i, 'owned'],
  [/already been activated by a different/i, 'used'],
  [/not valid or is not a product code/i, 'invalid'],
  [/too many recent activation attempts/i, 'rate-limited'],
  [/not available for purchase in this country/i, 'region'],
  [/requires ownership of another product/i, 'needs-base-game'],
];

export function classifySteamKeyDom(doc: Document): {
  outcome: SteamKeyOutcome;
  products: string[];
  message: string;
} | null {
  const receipt = doc.querySelector<HTMLElement>('#receipt_form');
  if (receipt && receipt.style.display !== 'none') {
    const products = [...receipt.querySelectorAll('.registerkey_lineitem')]
      .map((el) => el.textContent?.trim() ?? '')
      .filter(Boolean);
    return { outcome: 'activated', products, message: '' };
  }

  const errEl = doc.querySelector<HTMLElement>('#error_display');
  const message = errEl && errEl.style.display !== 'none' ? (errEl.textContent?.trim() ?? '') : '';
  if (!message) return null;

  for (const [pattern, outcome] of KEY_ERROR_RULES) {
    if (pattern.test(message)) {
      return { outcome, products: [], message };
    }
  }
  return { outcome: 'failed', products: [], message };
}

export function pendingReasonForSteamKeyOutcome(outcome: SteamKeyOutcome): PendingCodeReason {
  switch (outcome) {
    case 'invalid':
      return 'steam_invalid';
    case 'used':
      return 'steam_used';
    case 'rate-limited':
      return 'steam_rate_limited';
    case 'region':
      return 'steam_region';
    case 'needs-base-game':
      return 'steam_needs_base';
    case 'signed-out':
      return 'steam_signed_out';
    default:
      return 'steam_failed';
  }
}

export function steamKeyRegisterUrl(key: string, forceEnglish: boolean = false): string {
  const encoded = encodeURIComponent(key);
  return `https://store.steampowered.com/account/registerkey?key=${encoded}${forceEnglish ? '&l=english' : ''}`;
}
