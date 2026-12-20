import { isElementVisible } from '@/src/core/dom.ts';

export const MICROSOFT_REDEEM_URL = 'https://account.microsoft.com/billing/redeem';
export const MICROSOFT_STASH_MAX_AGE_MS = 5 * 60_000;
export const MICROSOFT_SUBMIT_LABELS = ['Next', 'Redeem', 'Confirm', 'Submit', 'Continue'] as const;

export function isMicrosoftBuyNowFramePath(pathname: string): boolean {
  return /\/store\/purchase\/buynowui\/redeemnow(?:\/.*)?$/i.test(pathname);
}

export function findMicrosoftCodeInput(doc: Document): HTMLInputElement | null {
  for (const input of doc.querySelectorAll('input')) {
    if (input.type === 'hidden' || !isElementVisible(input)) continue;
    const hint = [
      input.id,
      input.name,
      input.getAttribute('aria-label') ?? '',
      input.placeholder,
    ].join(' ');
    if (/code/i.test(hint)) {
      return input;
    }
  }
  return null;
}
