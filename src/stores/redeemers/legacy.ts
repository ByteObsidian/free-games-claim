import { buildRedeemHandoffUrl } from './handoff.ts';

export const LEGACY_SUBMISSION_MAX_AGE_MS = 5 * 60_000;

export function normalizeLegacyEmail(raw: string): string | null {
  const trimmed = raw.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed : null;
}

export function resolveLegacyPromoUrl(
  detailsDoc: Document,
  claimUrl: string,
  code: string,
  title: string,
): string | null {
  for (const a of detailsDoc.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    try {
      const parsed = new URL(a.href);
      if (parsed.origin === 'https://promo.legacygames.com' && parsed.pathname !== '/') {
        return buildRedeemHandoffUrl(parsed.toString(), code, title);
      }
    } catch {
      // Ignore malformed href
    }
  }

  const slugMatch = claimUrl.match(/\/claims\/([^/]+)-legacy\/dp\//i);
  if (slugMatch?.[1]) {
    return buildRedeemHandoffUrl(
      `https://promo.legacygames.com/${slugMatch[1]}-luna/`,
      code,
      title,
    );
  }
  return null;
}

export interface LegacyRedeemFields {
  form: HTMLFormElement;
  code: HTMLInputElement;
  email: HTMLInputElement;
  emailConfirm: HTMLInputElement;
  newsletter: HTMLInputElement | null;
}

export function locateLegacyPromoForm(doc: Document): LegacyRedeemFields | null {
  const code = doc.querySelector<HTMLInputElement>('input[name="coupon_code"]');
  const email = doc.querySelector<HTMLInputElement>('input[name="email"]');
  const emailConfirm = doc.querySelector<HTMLInputElement>('input[name="email_validate"]');
  const newsletter = doc.querySelector<HTMLInputElement>('input[name="newsletter_sub"]');
  const form = code?.form ?? null;
  if (!code || !email || !emailConfirm || !form) return null;
  return { form, code, email, emailConfirm, newsletter };
}

export function populateLegacyPromoForm(
  fields: LegacyRedeemFields,
  code: string,
  validEmail: string | null,
): void {
  fields.code.value = code;
  if (fields.newsletter) {
    fields.newsletter.checked = false;
  }
  if (validEmail) {
    fields.email.value = validEmail;
    fields.emailConfirm.value = validEmail;
  }
}

export function matchLegacyPendingSubmission<
  T extends { redeemUrl: string; submittedAt: number },
>(submissions: readonly T[], landedUrl: string, nowMs: number = Date.now()): T | null {
  const fresh = submissions.filter(
    (s) => nowMs - s.submittedAt >= 0 && nowMs - s.submittedAt <= LEGACY_SUBMISSION_MAX_AGE_MS,
  );
  if (fresh.length === 0) return null;

  try {
    const landedPath = new URL(landedUrl).pathname.replace(/\/+$/, '').toLowerCase();
    for (const entry of fresh) {
      const promoPath = new URL(entry.redeemUrl).pathname.replace(/\/+$/, '').toLowerCase();
      const slugMatch = promoPath.match(/^\/([^/]+)-luna$/);
      const slug = slugMatch?.[1];
      if (slug && (landedPath === `/${slug}-luna` || landedPath.endsWith(`-${slug}`))) {
        return entry;
      }
    }
  } catch {
    // Fallback below
  }

  return fresh.length === 1 ? fresh[0] : null;
}

export function evaluateLegacyLandingPage(
  landedUrl: string,
  doc: Document,
): { status: 'redeemed' } | { status: 'rejected'; detail: string } | { status: 'unconfirmed' } {
  try {
    const errParam = new URL(landedUrl).searchParams.get('error');
    if (errParam) {
      const decoded = atob(errParam.replace(/ /g, '+')).trim();
      return { status: 'rejected', detail: decoded || 'Legacy Games rejected the promo code' };
    }
  } catch {
    return { status: 'rejected', detail: 'Legacy Games returned an error parameter' };
  }

  if (locateLegacyPromoForm(doc)) {
    return { status: 'rejected', detail: 'Legacy Games rejected the promo code' };
  }

  for (const heading of doc.querySelectorAll('h1, h2, h3')) {
    if (/thanks for redeeming your amazon luna code/i.test(heading.textContent ?? '')) {
      return { status: 'redeemed' };
    }
  }

  return { status: 'unconfirmed' };
}
