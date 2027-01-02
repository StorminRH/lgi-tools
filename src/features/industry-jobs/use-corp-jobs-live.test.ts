import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { publishReadIdentity } from '@/platform/auth/read-identity';
import { industryJob } from './__tests__/job-fixture';
import type { CorpJobsResponse } from './api-contract';
import { useCorpJobsLive } from './use-corp-jobs-live';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('react', () => rt.react);
vi.mock('@/transport/api-client', () => ({ apiFetch }));

const empty: CorpJobsResponse = {
  corporations: [], names: {}, entityNames: {}, pendingEntityIds: [], refreshing: false,
};

beforeEach(() => {
  vi.useFakeTimers();
  apiFetch.mockReset();
  publishReadIdentity({ userId: 'account-a', characterId: 7 });
});

afterEach(() => {
  rt.unmount();
  publishReadIdentity(null);
  vi.useRealTimers();
});

test('an empty board stops polling when no pilot can sync corporation jobs', async () => {
  apiFetch.mockResolvedValue({ ok: true, data: empty });
  rt.render(useCorpJobsLive, []);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(rt.render(useCorpJobsLive, [])).toMatchObject({ loading: false, corporations: [] });
  expect(apiFetch).toHaveBeenCalledOnce();
});

test('unknown eligibility can recover corporation jobs on a cold-board recheck', async () => {
  const board: CorpJobsResponse = {
    ...empty,
    corporations: [{
      corporationId: 5000, data: { jobs: [industryJob()] }, lastRefreshedAt: null, syncError: null,
    }],
  };
  apiFetch.mockResolvedValueOnce({ ok: true, data: empty }).mockResolvedValueOnce({ ok: true, data: board });
  expect(rt.render(useCorpJobsLive, null).loading).toBe(true);
  await vi.advanceTimersByTimeAsync(4_000);
  expect(rt.render(useCorpJobsLive, null).corporations[0]?.data?.jobs).toHaveLength(1);
  expect(apiFetch).toHaveBeenCalledTimes(2);
});

test('rechecks an eligible empty board, resolves only missing and aged-out names and updates job status locally', async () => {
  vi.setSystemTime(new Date('2026-06-12T23:59:40Z'));
  const board: CorpJobsResponse = {
    corporations: [{
      corporationId: 5000, data: { jobs: [industryJob()] }, lastRefreshedAt: null, syncError: null,
    }],
    names: { 587: 'Rifter' },
    entityNames: { 5000: 'Foundry', 8: 'Old name' },
    pendingEntityIds: [7, 8],
    refreshing: false,
  };
  apiFetch
    .mockResolvedValueOnce({ ok: true, data: empty })
    .mockResolvedValueOnce({ ok: true, data: board })
    .mockResolvedValueOnce({ ok: true, data: { names: { 7: 'Pilot', 8: 'New name' } } });

  const jobs = () => rt.render(useCorpJobsLive, [7]);
  expect(jobs()).toMatchObject({ loading: true, corporations: [], names: {}, entityNames: {} });
  await vi.advanceTimersByTimeAsync(4_000);
  expect(jobs()).toMatchObject({ loading: false, names: board.names, entityNames: board.entityNames });
  expect(apiFetch).toHaveBeenLastCalledWith(expect.objectContaining({ path: '/api/eve/names' }), {
    body: { ids: [7, 8] },
    signal: expect.any(AbortSignal),
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(jobs().entityNames).toEqual({ 7: 'Pilot', 8: 'New name', 5000: 'Foundry' });
  expect(jobs().corporations[0]?.data?.jobs[0]?.status).toBe('active');
  await vi.advanceTimersByTimeAsync(26_000);
  expect(jobs().corporations[0]?.data?.jobs[0]?.status).toBe('ready');
  expect(apiFetch).toHaveBeenCalledTimes(3);
});
