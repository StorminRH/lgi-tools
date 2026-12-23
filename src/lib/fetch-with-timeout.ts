export const OUTBOUND_FETCH_TIMEOUT_MS = 10_000;

export const SDE_DOWNLOAD_TIMEOUT_MS = 60_000;
export const SDE_HTTP_TABLES_TIMEOUT_MS = 60_000;

/**
 * Wraps `fetch`, attaching an abort signal that fires after `timeoutMs`.
 * Callers keep setting their own headers. If a caller (e.g. jose's
 * `customFetch` hook, which forwards jose's own `init`) already supplied a
 * `signal`, its abort is forwarded so either it or the timeout can abort the
 * request — the timeout never silently drops a caller's cancellation.
 *
 * On Node the combined signal keeps caller cancellation attached while the
 * body is read, even after the header timer is cleared. Convex lacks the
 * static signal helpers, so retain manual forwarding there.
 */
export function fetchWithTimeout(
  input: string | URL,
  init?: RequestInit,
  timeoutMs: number = OUTBOUND_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('signal timed out', 'TimeoutError'));
  }, timeoutMs);
  const callerSignal = init?.signal;
  if (callerSignal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    const signal = AbortSignal.any([callerSignal, controller.signal]);
    return fetch(input, { ...init, signal }).finally(() => clearTimeout(timer));
  }
  const forwardAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal != null) {
    if (callerSignal.aborted) forwardAbort();
    else callerSignal.addEventListener('abort', forwardAbort, { once: true });
  }
  return fetch(input, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', forwardAbort);
  });
}
