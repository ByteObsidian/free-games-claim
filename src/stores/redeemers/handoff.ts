import { browser } from 'wxt/browser';
import {
  dispatchUserClick,
  isElementVisible,
  setNativeInputValue,
  sleep,
} from '@/src/core/dom.ts';
import type { PendingCode, PendingCodeReason } from '@/src/core/models.ts';
import { mutateStorage } from '@/src/core/storage.ts';

export function pendingCodeKey(entry: Pick<PendingCode, 'code' | 'redeemUrl'>): string {
  return entry.code.trim() || entry.redeemUrl.trim();
}

export async function savePendingCodeInBackground(entry: PendingCode): Promise<void> {
  const key = pendingCodeKey(entry);
  if (!key) return;
  await mutateStorage('pendingRedemptions', [], (list) => {
    const existing = Array.isArray(list) ? list : [];
    const filtered = existing.filter((item) => pendingCodeKey(item) !== key);
    return [entry, ...filtered];
  });
}

export async function dropPendingCodeInBackground(keyOrCode: string): Promise<void> {
  const target = keyOrCode.trim();
  if (!target) return;
  await mutateStorage('pendingRedemptions', [], (list) => {
    const existing = Array.isArray(list) ? list : [];
    return existing.filter(
      (item) => pendingCodeKey(item) !== target && item.code.trim() !== target,
    );
  });
}

export async function sendAddPendingCode(entry: PendingCode): Promise<void> {
  try {
    await browser.runtime.sendMessage({
      target: 'background',
      action: 'pendingCode',
      data: { op: 'add', entry },
    });
  } catch {
    await savePendingCodeInBackground(entry);
  }
}

export async function sendRemovePendingCode(keyOrCode: string): Promise<void> {
  try {
    await browser.runtime.sendMessage({
      target: 'background',
      action: 'pendingCode',
      data: { op: 'remove', key: keyOrCode },
    });
  } catch {
    await dropPendingCodeInBackground(keyOrCode);
  }
}

export async function stashManualRedeemFallback(params: {
  code: string;
  platform: string;
  title: string;
  redeemUrl: string;
  reason?: PendingCodeReason;
  detail?: string;
}): Promise<void> {
  await sendAddPendingCode({
    code: params.code,
    platform: params.platform,
    title: params.title,
    redeemUrl: params.redeemUrl,
    addedAt: new Date().toISOString(),
    ...(params.reason ? { reason: params.reason } : {}),
    ...(params.detail ? { detail: params.detail } : {}),
  });

  if (params.code) {
    try {
      await Promise.race([
        navigator.clipboard.writeText(params.code),
        sleep(2_000),
      ]);
    } catch {
      // Best-effort clipboard write
    }
  }
}

export function buildRedeemHandoffUrl(
  baseUrl: string,
  code: string,
  title?: string,
): string {
  const url = new URL(baseUrl);
  url.searchParams.set('extCode', code);
  if (title?.trim()) {
    url.searchParams.set('extTitle', title.trim());
  }
  return url.toString();
}

export function readRedeemHandoffParams(
  search: string,
  defaultTitle: string,
): { code: string; title: string } | null {
  const params = new URLSearchParams(search);
  const code = params.get('extCode')?.trim() ?? '';
  if (!code) return null;
  const title = params.get('extTitle')?.trim() || defaultTitle;
  return { code, title };
}

export async function runTwoStepCodeSubmit(params: {
  doc: Document;
  input: HTMLInputElement;
  code: string;
  buttonLabels: readonly string[];
  timeoutMs?: number;
}): Promise<'redeemed' | 'stalled'> {
  const { doc, input, code, buttonLabels, timeoutMs = 20_000 } = params;
  setNativeInputValue(input, code);

  const normalizedTargets = new Set(buttonLabels.map((l) => l.trim().toLowerCase()));
  const findClickableSubmit = (): HTMLButtonElement | null => {
    for (const btn of doc.querySelectorAll('button')) {
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') continue;
      if (!isElementVisible(btn)) continue;
      const label = btn.textContent?.trim().toLowerCase() ?? '';
      if (normalizedTargets.has(label)) return btn;
    }
    return null;
  };

  let clicks = 0;
  let lastClickedLabel = '';
  let missingSince: number | null = null;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline && clicks < 4) {
    const btn = findClickableSubmit();
    if (btn) {
      missingSince = null;
      const label = btn.textContent?.trim().toLowerCase() ?? '';
      if (label !== lastClickedLabel) {
        lastClickedLabel = label;
        clicks++;
        dispatchUserClick(btn);
        await sleep(600);
        continue;
      }
    } else if (clicks > 0) {
      if (missingSince === null) {
        missingSince = Date.now();
      } else if (Date.now() - missingSince >= 1_000) {
        return 'redeemed';
      }
    }
    await sleep(250);
  }

  return 'stalled';
}
