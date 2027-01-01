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
  let content = 'v1';
  vi.stubGlobal('document', { querySelector: () => ({ content }) });
  try {
    apiFetchMock.mockReset();
    apiFetchMock.mockResolvedValueOnce({ ok: true, data: { version: content, systems: [[1, ['A']]] } } as never);
    expect(await Promise.all([loadSystemStatics(1), loadSystemStatics(2)])).toEqual([['A'], []]);
    expect(apiFetchMock).toHaveBeenCalledOnce();
    content = 'v2';
    apiFetchMock.mockResolvedValueOnce(offline).mockResolvedValueOnce(promoted(['B']));
    expect(await loadSystemStatics(1)).toEqual(['B']);
  } finally {
    vi.unstubAllGlobals();
  }
});
