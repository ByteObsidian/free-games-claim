import { StoreId, type GameOffer, type PrimeExternalStore } from '@/src/core/models.ts';
import {
  detectPrimeExternalStore,
  PRIME_EXTERNAL_STORE_LABELS,
} from './luna.ts';

const COLLECTED_WORDS = new Set([
  'collected',
  'eingesammelt',
  'obtenido',
  'récupéré',
  'raccolto',
  'geclaimd',
  'zebrane',
  'coletado',
  'recolhido',
  'hämtat',
  'toplandı',
  'تم الحصول عليها',
  '入手済み',
]);

// Matches 3-to-5 hyphenated 5-char groups (Legacy/Microsoft) OR 12-24 uppercase alphanumeric (GOG).
export const PRIME_REDEEM_CODE_REGEX =
  /\b[A-Z0-9]{5}(?:-[A-Z0-9]{5}){2,4}|\b(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*[0-9])[A-Z0-9]{12,24}\b/;

export function readPrimeLoginFromDom(doc: Document): {
  loggedIn: boolean | null;
  hasPrime: boolean;
} {
  const hasUser = doc.querySelector('[data-a-target="user-dropdown-first-name-text"]') !== null;
  const hasSignInBtn =
    doc.querySelector('[data-a-target="sign-in-button"]') !== null ||
    [...doc.querySelectorAll('button')].some(
      (b) => (b.textContent?.trim().toLowerCase() ?? '') === 'sign in',
    );
  const hasTryPrime =
    doc.querySelector('[data-a-target="try-prime-button"]') !== null ||
    [...doc.querySelectorAll('button')].some(
      (b) => (b.textContent?.trim().toLowerCase() ?? '') === 'try prime',
    );

  const loggedIn = hasUser ? true : hasSignInBtn ? false : null;
  return { loggedIn, hasPrime: !hasTryPrime };
}

export function isPrimeCardCollected(card: Element): boolean {
  return [...card.querySelectorAll('p')].some((p) =>
    COLLECTED_WORDS.has(p.textContent?.trim().toLowerCase() ?? ''),
  );
}

export interface ParsedPrimeDomCard {
  offer: GameOffer;
  inPlaceButton: HTMLButtonElement | null;
  externalStore: PrimeExternalStore | null;
}

export function parsePrimeClaimsDom(doc: Document): ParsedPrimeDomCard[] {
  const container = doc.querySelector('div[data-a-target="offer-list-FGWP_FULL"]');
  if (!container) return [];

  const cards: ParsedPrimeDomCard[] = [];
  for (const card of container.querySelectorAll('.item-card__action')) {
    const root = card.closest('[class*="item-card"]') ?? card;
    const title =
      root.querySelector('.item-card-details__body__primary')?.textContent?.trim() ?? '';
    if (!title) continue;

    const imgEl = root.querySelector<HTMLImageElement>('img.tw-image');
    const rawImg =
      imgEl?.getAttribute('src') ||
      imgEl?.getAttribute('data-src') ||
      imgEl?.getAttribute('data-lazy') ||
      '';
    const img = rawImg ? new URL(rawImg, doc.location?.href || 'https://luna.amazon.com').toString() : '/icon/128.png';

    const inPlaceButton = root.querySelector<HTMLButtonElement>(
      'button[data-a-target="FGWPOffer"]',
    );
    const href = root.querySelector<HTMLAnchorElement>('a[href]')?.href ?? 'https://gaming.amazon.com/home';
    const externalStore = inPlaceButton ? null : detectPrimeExternalStore(href);
    const claimed = isPrimeCardCollected(root);

    cards.push({
      offer: {
        title,
        platform: StoreId.Prime,
        link: inPlaceButton ? 'https://gaming.amazon.com/home' : href,
        img,
        ...(externalStore ? { store: PRIME_EXTERNAL_STORE_LABELS[externalStore] } : {}),
        ...(claimed ? { claimed: true } : {}),
      },
      inPlaceButton,
      externalStore,
    });
  }
  return cards;
}

export function findPrimeDetailsClaimButton(doc: Document): HTMLButtonElement | null {
  const target = doc.querySelector<HTMLButtonElement>(
    'button[data-a-target="buy-box_call-to-action"]',
  );
  if (target) return target;
  for (const btn of doc.querySelectorAll('button')) {
    if ((btn.textContent?.trim().toLowerCase() ?? '') === 'get game') {
      return btn;
    }
  }
  return null;
}

export function extractPrimeRedeemCodeFromDom(doc: Document): string | null {
  for (const input of doc.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])')) {
    const valMatch = input.value.trim().match(PRIME_REDEEM_CODE_REGEX);
    if (valMatch) return valMatch[0];
  }
  const bodyMatch = (doc.body?.textContent ?? '').match(PRIME_REDEEM_CODE_REGEX);
  return bodyMatch ? bodyMatch[0] : null;
}
