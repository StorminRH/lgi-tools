import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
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

  it('marks a failed request with the host alone', async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError('fetch failed'));
    const failure = await fetchWithTimeout('https://user@example.test:8443/users/7?token=x').catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: 'TypeError', service: 'example.test' });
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

/** A local server that sends its headers and the start of a body, then nothing more. */
async function stalledServer() {
  const closed = Promise.withResolvers<void>();
  const server = createServer((_request, response) => {
    response.on('close', () => closed.resolve());
    response.writeHead(200, { 'content-type': 'application/json' });
    response.write('{"a":');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  onTestFinished(() => new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  }));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, closed: closed.promise };
}

describe('fetchWithTimeout against a body that stalls', () => {
  it('lets the caller cancel the read and closes the connection', async () => {
    const { url, closed } = await stalledServer();
    const caller = new AbortController();
    const response = await fetchWithTimeout(url, { method: 'POST', signal: caller.signal });
    const read = expect(response.json()).rejects.toThrow('caller left');
    caller.abort(new Error('caller left'));
    await read;
    await closed;
  });

  it('ends its own timeout at the headers', async () => {
    const { url } = await stalledServer();
    const caller = new AbortController();
    const response = await fetchWithTimeout(url, { signal: caller.signal }, 100);
    const settled = vi.fn();
    const read = response.text().then(settled, settled);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(settled).not.toHaveBeenCalled();
    caller.abort(new Error('done'));
    await read;
  });
});
