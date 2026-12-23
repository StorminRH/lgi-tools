import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWithTimeout } from './fetch-with-timeout';

function abortAwareFetch() {
  return vi.fn(
    (_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal == null) return;
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        signal.addEventListener('abort', () => reject(signal.reason));
      }),
  );
}

describe('fetchWithTimeout', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('attaches an AbortSignal to the outgoing request', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 200 }));

    await fetchWithTimeout('https://example.test/');

    const [, init] = fetchSpy.mock.calls[0];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('rejects with a TimeoutError once the timeout elapses', async () => {
    fetchSpy.mockImplementation(abortAwareFetch());

    await expect(fetchWithTimeout('https://example.test/', undefined, 5)).rejects.toMatchObject({
      name: 'TimeoutError',
    });
  });

  it('resolves normally when the response beats the timeout', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const res = await fetchWithTimeout('https://example.test/', undefined, 5_000);
    expect(res.status).toBe(200);
  });

  it('forwards cancellation in runtimes without AbortSignal.any', async () => {
    const caller = new AbortController();
    fetchSpy.mockImplementation(abortAwareFetch());
    vi.stubGlobal('AbortSignal', undefined);
    try {
      const pending = fetchWithTimeout('https://example.test/', { signal: caller.signal });
      caller.abort(new Error('cancelled'));
      await expect(pending).rejects.toThrow('cancelled');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('honors a caller-provided signal alongside the timeout', async () => {
    fetchSpy.mockImplementation(abortAwareFetch());
    const controller = new AbortController();

    const pending = fetchWithTimeout(
      'https://example.test/',
      { signal: controller.signal },
      5_000,
    );
    controller.abort(new Error('caller cancelled'));

    await expect(pending).rejects.toThrow('caller cancelled');
  });

  it('aborts immediately when the caller signal is already aborted', async () => {
    fetchSpy.mockImplementation(abortAwareFetch());
    const controller = new AbortController();
    controller.abort(new Error('cancelled before dispatch'));

    await expect(
      fetchWithTimeout('https://example.test/', { signal: controller.signal }, 5_000),
    ).rejects.toThrow('cancelled before dispatch');
  });
});
