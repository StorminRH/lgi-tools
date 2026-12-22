import { beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ pausedFor: vi.fn(), runAfterResponse: vi.fn(), refresh: vi.fn() }));
vi.mock('@/platform/esi/maintenance', () => ({ esiPausedFor: h.pausedFor }));
vi.mock('@/lib/after-response', () => ({ runAfterResponse: h.runAfterResponse }));
vi.mock('@/data/eve-status/refresh', () => ({ refreshServerStatusOnView: h.refresh }));

import { refreshStateOf, refreshUnlessPaused } from './refresh-state';

beforeEach(() => vi.resetAllMocks());

test('a view with nothing due asks for no shared state', async () => {
  expect(await refreshStateOf(false)).toBe(false);
  expect(h.pausedFor).not.toHaveBeenCalled();
});

test('a due view refreshes while ESI is up, and only asks for the status check while it is paused', async () => {
  h.pausedFor.mockResolvedValue(null);
  expect(await refreshStateOf(true)).toBe(true);
  expect(h.runAfterResponse).not.toHaveBeenCalled();

  h.pausedFor.mockResolvedValue(120);
  expect(await refreshStateOf(true)).toBe('paused');
  expect(h.runAfterResponse).toHaveBeenCalledExactlyOnceWith('eve-status', 'status refresh', h.refresh);
});

test('a refresh scheduled without a due check is dropped while ESI is paused', async () => {
  const refresh = vi.fn();
  h.pausedFor.mockResolvedValueOnce(120);
  await refreshUnlessPaused(refresh);
  expect(refresh).not.toHaveBeenCalled();
  h.pausedFor.mockResolvedValueOnce(null);
  await refreshUnlessPaused(refresh);
  expect(refresh).toHaveBeenCalledOnce();
});
