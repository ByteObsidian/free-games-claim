export const DEFAULT_HTTP_TIMEOUT_MS = 60_000;
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000] as const;

export class NetworkFailureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkFailureError';
  }
}

// HTTP 403 from a store page/API: counts as transient network grace for health warnings,
// while still allowing a real browser fallback tab to try passing Cloudflare/bot gates.
export class StoreRefusedFailureError extends NetworkFailureError {
  constructor(message: string) {
    super(message);
    this.name = 'StoreRefusedFailureError';
  }
}

export class StoreMarkupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoreMarkupError';
  }
}

export class StoreAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoreAuthError';
  }
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export interface RetryFetchOptions extends RequestInit {
  timeoutMs?: number;
  retryDelaysMs?: readonly number[];
  fetchImpl?: typeof fetch;
}

export async function requestWithRetry(
  url: string,
  options: RetryFetchOptions = {},
): Promise<Response> {
  const {
    timeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
    retryDelaysMs = RETRY_DELAYS_MS,
    fetchImpl = fetch,
    signal: callerSignal,
    ...init
  } = options;

  const deadlineSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = callerSignal
    ? AbortSignal.any([callerSignal, deadlineSignal])
    : deadlineSignal;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
    try {
      const response = await fetchImpl(url, { ...init, signal: combinedSignal });
      if (!isRetryableStatus(response.status) || attempt === retryDelaysMs.length) {
        return response;
      }
      await response.body?.cancel().catch(() => undefined);
    } catch (err) {
      lastError = err;
      if (combinedSignal.aborted || attempt === retryDelaysMs.length) {
        throw new NetworkFailureError(
          err instanceof Error ? err.message : `Request to ${url} failed`,
        );
      }
    }
    await pause(retryDelaysMs[attempt], combinedSignal).catch((err) => {
      throw new NetworkFailureError(
        err instanceof Error ? err.message : `Request to ${url} timed out`,
      );
    });
  }

  throw new NetworkFailureError(
    lastError instanceof Error ? lastError.message : `Request to ${url} failed`,
  );
}

export function ensureStoreResponse(response: Response, storeLabel: string): Response {
  if (response.ok) return response;
  if (response.status === 403) {
    throw new StoreRefusedFailureError(`${storeLabel} refused request (HTTP 403)`);
  }
  if (response.status === 407 || response.status === 429 || response.status >= 500) {
    throw new NetworkFailureError(`${storeLabel} answered HTTP ${response.status}`);
  }
  throw new StoreMarkupError(`${storeLabel} answered unexpected HTTP ${response.status}`);
}
