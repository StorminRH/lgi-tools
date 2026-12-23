import { nameService } from './failure-reason';

export const OUTBOUND_FETCH_TIMEOUT_MS = 10_000;

export const SDE_DOWNLOAD_TIMEOUT_MS = 60_000;
export const SDE_HTTP_TABLES_TIMEOUT_MS = 60_000;

const HOST = /^https?:\/\/(?:[^/?#@]*@)?([^/:?#]+)/;

/**
 * Wraps `fetch`, attaching an abort signal that fires after `timeoutMs`.
 * Callers keep setting their own headers. If a caller (e.g. jose's
 * `customFetch` hook, which forwards jose's own `init`) already supplied a
 * `signal`, its abort is forwarded so either it or the timeout can abort the
 * request — the timeout never silently drops a caller's cancellation.
 *
 * The timeout ends when the headers arrive. The caller's signal goes on
 * covering the body, as it does for a plain `fetch`. Convex lacks the static
 * signal helpers, so forwarding is manual there. It leaves a listener on the
 * caller's signal, so pass one that lives as long as the request and not as
 * long as the process.
 */
export async function fetchWithTimeout(
  input: string | URL,
  init?: RequestInit,
  timeoutMs: number = OUTBOUND_FETCH_TIMEOUT_MS,
): Promise<Response> {
  try {
    return await fetchUntilHeaders(input, init, timeoutMs);
  } catch (error) {
    const host = HOST.exec(String(input))?.[1];
    if (host) nameService(error, host);
    throw error;
  }
}

function fetchUntilHeaders(
  input: string | URL,
  init: RequestInit | undefined,
  timeoutMs: number,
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
  return fetch(input, { ...init, signal: controller.signal })
    .catch((error: unknown) => {
      callerSignal?.removeEventListener('abort', forwardAbort);
      throw error;
    })
    .finally(() => clearTimeout(timer));
}
