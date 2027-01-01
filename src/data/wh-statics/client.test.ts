import { expect, test, vi } from 'vitest';
import { apiFetch } from '@/transport/api-client';
import { loadSystemStatics } from './client';

vi.mock('@/transport/api-client', () => ({ apiFetch: vi.fn() }));

const apiFetchMock = vi.mocked(apiFetch);

const promoted = (statics: string[]) => ({
  ok: true,
  status: 200,
  data: { statics },
  headers: new Headers(),
}) as never;

const offline = {
  ok: false,
  kind: 'network',
  aborted: false,
  cause: new Error('offline'),
} as never;

test('loads statics, shares one in-flight read, retries a failure, and refetches after completion', async () => {
  apiFetchMock.mockReset();
  apiFetchMock.mockResolvedValueOnce(promoted(['B274']));
  await expect(loadSystemStatics(31_000_001)).resolves.toEqual(['B274']);

  apiFetchMock.mockResolvedValueOnce(offline);
  await expect(loadSystemStatics(31_000_002)).rejects.toThrow('system statics network');

  apiFetchMock.mockResolvedValueOnce(offline);
  await expect(loadSystemStatics(31_000_003)).rejects.toThrow();
  apiFetchMock.mockResolvedValueOnce(promoted(['C247']));
  const [first, second] = await Promise.all([
    loadSystemStatics(31_000_003),
    loadSystemStatics(31_000_003),
  ]);
  expect(first).toEqual(['C247']);
  expect(second).toBe(first);
  expect(apiFetchMock).toHaveBeenCalledTimes(4);

  apiFetchMock.mockResolvedValueOnce(promoted(['N062']));
  await expect(loadSystemStatics(31_000_003)).resolves.toEqual(['N062']);
  expect(apiFetchMock).toHaveBeenCalledTimes(5);
});

test('all pickers share the immutable snapshot and retry on a promoted version', async () => {
  vi.useFakeTimers();
  let content = 'v1';
  vi.stubGlobal('document', { querySelector: () => ({ content }) });
  try {
    apiFetchMock.mockReset();
    apiFetchMock.mockResolvedValueOnce({ ok: true, data: { version: content, systems: [[1, ['A']]] } } as never);
    expect(await Promise.all([loadSystemStatics(1), loadSystemStatics(2)])).toEqual([['A'], []]);
    expect(apiFetchMock).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(59_999);
    expect(await loadSystemStatics(1)).toEqual(['A']);
    expect(apiFetchMock).toHaveBeenCalledOnce();

    // The document stays mounted with v1, even after a second promotion.
    vi.advanceTimersByTime(1);
    const current = { ok: true, data: { version: 'v2' } } as never;
    const check = Promise.withResolvers<typeof current>();
    apiFetchMock.mockReturnValueOnce(check.promise)
      .mockResolvedValueOnce({ ok: true, data: { version: 'v2', systems: [[1, ['C']]] } } as never);
    const first = vi.fn();
    const second = vi.fn();
    const pending = Promise.all([loadSystemStatics(1, first), loadSystemStatics(2, second)]);
    expect(first).toHaveBeenCalledWith(['A']);
    expect(second).toHaveBeenCalledWith([]);
    expect(apiFetchMock).toHaveBeenCalledTimes(2);
    expect(apiFetchMock.mock.calls[1]?.[1]).toMatchObject({ signal: expect.any(AbortSignal) });
    check.resolve(current);
    expect(await pending).toEqual([['C'], []]);
    expect(apiFetchMock).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(60_000);
    apiFetchMock.mockResolvedValueOnce(current);
    expect(await loadSystemStatics(1)).toEqual(['C']);
    expect(apiFetchMock).toHaveBeenCalledTimes(4);

    content = 'v3';
    apiFetchMock.mockResolvedValueOnce(offline).mockResolvedValueOnce(promoted(['B']));
    expect(await loadSystemStatics(1)).toEqual(['B']);

    const reopened = vi.fn();
    apiFetchMock.mockResolvedValueOnce(offline).mockResolvedValueOnce(offline);
    await expect(loadSystemStatics(1, reopened)).rejects.toThrow();
    expect(reopened).toHaveBeenCalledWith(['B']);

    // A promotion between the digest read and asset fetch must not pin a
    // rejected promise. The next picker can fetch the newer version.
    apiFetchMock.mockResolvedValueOnce({ ok: true, data: { version: 'v3' } } as never)
      .mockResolvedValueOnce(offline).mockResolvedValueOnce(promoted(['D']));
    expect(await loadSystemStatics(1)).toEqual(['D']);
    apiFetchMock.mockResolvedValueOnce({ ok: true, data: { version: 'v4' } } as never)
      .mockResolvedValueOnce({ ok: true, data: { version: 'v4', systems: [[1, ['E']]] } } as never);
    expect(await loadSystemStatics(1)).toEqual(['E']);
    const afterPromotion = vi.fn();
    expect(await loadSystemStatics(1, afterPromotion)).toEqual(['E']);
    expect(afterPromotion).toHaveBeenCalledWith(['E']);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
