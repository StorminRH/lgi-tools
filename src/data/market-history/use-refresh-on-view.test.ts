import { expect, test, vi } from 'vitest';
import { settle } from '@/lib/__tests__/hook-runtime';
import type { MarketHistoryInputs } from './types';

const h = vi.hoisted(() => ({ apiFetch: vi.fn() }));
const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());

vi.mock('react', () => rt.react);
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));

import { useRefreshHistoryOnView } from './use-refresh-on-view';

const inputsFor = (typeId: number): MarketHistoryInputs => ({
  typeId,
  averageDailyVolume: [{ days: 7, adv: typeId }],
  volumeCv: null,
  priceVolatility: null,
  daysCovered: 1,
  latestDate: '2026-09-26',
});

function freshMount() {
  rt.unmount();
  h.apiFetch.mockReset();
}

const view = (typeIds: number[], enabled: boolean, onResult: (inputs: Map<number, MarketHistoryInputs>) => void) =>
  rt.render(useRefreshHistoryOnView, typeIds, { enabled, onResult });

test('refreshes unique type ids once enabled, keeps the run as ids change, and publishes to the latest callback', async () => {
  freshMount();
  const idle = vi.fn();
  view([34], false, idle);
  view([], true, idle);
  await settle();
  expect(h.apiFetch).not.toHaveBeenCalled();
  expect(idle).not.toHaveBeenCalled();

  freshMount();
  let resolve: (value: unknown) => void = () => {};
  h.apiFetch.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
  const first = vi.fn();
  view([34, 34, 35], true, first);
  const [, init] = h.apiFetch.mock.calls[0]!;
  expect(init).toMatchObject({ body: { typeIds: [34, 35] }, cache: 'no-store' });

  // A new id list and callback while the read is out start no second read.
  const latest = vi.fn();
  view([36], true, latest);
  expect(h.apiFetch).toHaveBeenCalledOnce();
  resolve({ ok: true, data: { inputs: [inputsFor(34), inputsFor(35)] } });
  await settle();
  expect(first).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledExactlyOnceWith(new Map([[34, inputsFor(34)], [35, inputsFor(35)]]));
});

test('publishes nothing on refused or unreachable refreshes, or once unmounted', async () => {
  freshMount();
  const refused = vi.fn();
  h.apiFetch.mockResolvedValueOnce({ ok: false, kind: 'api', status: 429, error: {} });
  view([34], true, refused);
  await settle();
  expect(h.apiFetch).toHaveBeenCalledOnce();
  expect(refused).not.toHaveBeenCalled();

  freshMount();
  const offline = vi.fn();
  h.apiFetch.mockResolvedValueOnce({ ok: false, kind: 'network', aborted: false, cause: new Error('offline') });
  view([34], true, offline);
  await settle();
  expect(h.apiFetch).toHaveBeenCalledOnce();
  expect(offline).not.toHaveBeenCalled();

  freshMount();
  let resolve: (value: unknown) => void = () => {};
  h.apiFetch.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
  const leaving = vi.fn();
  view([34], true, leaving);
  const [, init] = h.apiFetch.mock.calls[0]!;
  rt.unmount();
  expect((init as { signal: AbortSignal }).signal.aborted).toBe(true);
  resolve({ ok: true, data: { inputs: [inputsFor(34)] } });
  await settle();
  expect(leaving).not.toHaveBeenCalled();
});

test('replays fresh history on return and requests only due IDs, including at exact expiry', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const now = Date.now();
    const emit = vi.fn();
    // This browser's clock is ten minutes behind the server.
    const serverNow = now + 600_000;
    const warm = { ...inputsFor(601), expiresAt: serverNow + 5000 };
    const due = { ...inputsFor(602), expiresAt: null };
    freshMount();
    h.apiFetch.mockResolvedValueOnce({ ok: true, data: { serverNow, inputs: [warm, due] } });
    view([601, 602], true, emit);
    await settle();

    freshMount();
    emit.mockClear();
    h.apiFetch.mockResolvedValueOnce({ ok: true, data: { inputs: [] } });
    view([601], true, emit);
    await settle();
    expect(h.apiFetch).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledExactlyOnceWith(new Map([[601, inputsFor(601)]]));

    freshMount();
    emit.mockClear();
    h.apiFetch.mockResolvedValueOnce({ ok: false, kind: 'api', status: 429, error: {} });
    view([601, 602], true, emit);
    await settle();
    expect(h.apiFetch.mock.calls[0]![1].body).toEqual({ typeIds: [602] });
    expect(emit).toHaveBeenCalledExactlyOnceWith(new Map([[601, inputsFor(601)]]));

    freshMount();
    vi.setSystemTime(now + 5000);
    h.apiFetch.mockResolvedValueOnce({ ok: true, data: { inputs: [] } });
    view([601, 602], true, emit);
    await settle();
    expect(h.apiFetch.mock.calls[0]![1].body).toEqual({ typeIds: [601, 602] });
  } finally {
    rt.unmount();
    vi.useRealTimers();
  }
});

test('concurrent product views share one history refresh and can leave independently', async () => {
  freshMount();
  const response = Promise.withResolvers<unknown>();
  h.apiFetch.mockReturnValue(response.promise);
  const left = vi.fn();
  const right = vi.fn();
  const usePair = (showLeft: boolean) => {
    useRefreshHistoryOnView([701], { enabled: showLeft, onResult: left });
    useRefreshHistoryOnView([701], { enabled: true, onResult: right });
  };
  rt.render(usePair, true);
  rt.render(usePair, false);
  expect(h.apiFetch).toHaveBeenCalledOnce();
  expect(h.apiFetch.mock.calls[0]![1].signal.aborted).toBe(false);
  response.resolve({ ok: true, data: { inputs: [inputsFor(701)] } });
  await settle();
  expect(left).not.toHaveBeenCalled();
  expect(right).toHaveBeenCalledExactlyOnceWith(new Map([[701, inputsFor(701)]]));
  rt.unmount();
});
