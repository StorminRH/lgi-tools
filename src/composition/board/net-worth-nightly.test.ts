import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listUserIds: vi.fn(),
  record: vi.fn(),
  revalued: vi.fn(),
  mark: vi.fn(),
  jobRuns: vi.fn(),
}));

vi.mock('@/platform/auth/linked-characters', () => ({ listUserIdsWithLinkedCharacters: mocks.listUserIds }));
vi.mock('@/features/net-worth/queries', () => ({ readRevaluedTimes: mocks.revalued, markRevalued: mocks.mark }));
vi.mock('@/data/job-runs/queries', () => ({ readJobRuns: mocks.jobRuns }));
vi.mock('./board-view', () => ({ recordNetWorthSnapshot: mocks.record }));

import { revalueAllNetWorth } from './net-worth-nightly';

const NOW = new Date('2026-10-02T12:10:00Z');

describe('revalueAllNetWorth', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    mocks.listUserIds.mockReset().mockResolvedValue(['a', 'b', 'c']);
    mocks.revalued.mockReset().mockResolvedValue(new Map());
    mocks.mark.mockReset().mockResolvedValue(undefined);
    mocks.jobRuns.mockReset().mockResolvedValue(new Map());
    mocks.record.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('records every linked account for the same day', async () => {
    await expect(revalueAllNetWorth(NOW.getTime() + 60_000, NOW)).resolves.toEqual({
      accounts: 3, revalued: 3, failed: 0, deferred: 0,
    });
    expect(mocks.record.mock.calls).toEqual([['a', NOW], ['b', NOW], ['c', NOW]]);
  });

  it('starts with the accounts left longest, so a repeat takes up those a deadline cut off', async () => {
    mocks.revalued.mockResolvedValue(new Map([
      ['a', new Date('2026-10-02T11:40:00Z')], ['b', new Date('2026-10-01T12:00:00Z')],
    ]));
    await revalueAllNetWorth(NOW.getTime() + 60_000, NOW);
    expect(mocks.record.mock.calls.map(([userId]) => userId)).toEqual(['c', 'b', 'a']);
  });

  it('finishes a roster too long for one run over the next, accounts that record nothing included', async () => {
    // 'a' was done before today's sweep finished, so it is owed again.
    const done = new Map([['a', new Date('2026-10-02T11:30:00Z')]]);
    mocks.jobRuns.mockResolvedValue(new Map([['cron:prices', { lastSuccessAt: new Date('2026-10-02T12:09:00Z') }]]));
    mocks.revalued.mockImplementation(async () => new Map(done));
    mocks.mark.mockImplementation(async (userId: string, at: Date) => { done.set(userId, at); });
    // Recording nothing is a success here: the snapshot writes no day for a pilot it cannot value.
    mocks.record.mockImplementation(async () => { vi.advanceTimersByTime(30_000); });
    const run = () => revalueAllNetWorth(Date.now() + 60_000, new Date());
    await expect(run()).resolves.toEqual({ accounts: 3, revalued: 2, failed: 0, deferred: 1 });
    await expect(run()).resolves.toEqual({ accounts: 1, revalued: 1, failed: 0, deferred: 0 });
    await expect(run()).resolves.toEqual({ accounts: 0, revalued: 0, failed: 0, deferred: 0 });
    expect(mocks.record.mock.calls.map(([userId]) => userId)).toEqual(['b', 'c', 'a']);
  });

  it('leaves a failed account owed to the next run', async () => {
    mocks.record.mockRejectedValueOnce(new Error('boom'));
    await revalueAllNetWorth(NOW.getTime() + 60_000, NOW);
    expect(mocks.mark.mock.calls).toEqual([['b', NOW], ['c', NOW]]);
  });

  it.each([
    ["the last sweep that succeeded was yesterday's", async () => new Map([['cron:prices', { lastSuccessAt: new Date('2026-10-01T12:00:00Z') }]])],
    ['the record cannot be read', async () => { throw new Error('offline'); }],
  ])('revalues everyone when %s', async (_label, read) => {
    mocks.jobRuns.mockImplementation(read);
    mocks.revalued.mockResolvedValue(new Map([['a', new Date('2026-10-01T12:10:00Z')]]));
    await expect(revalueAllNetWorth(NOW.getTime() + 60_000, NOW)).resolves.toMatchObject({ accounts: 3, revalued: 3 });
  });

  it('reports nothing to do with no linked account', async () => {
    mocks.listUserIds.mockResolvedValue([]);
    await expect(revalueAllNetWorth(NOW.getTime() + 60_000, NOW)).resolves.toEqual({
      accounts: 0, revalued: 0, failed: 0, deferred: 0,
    });
  });

  it('counts a failed account and carries on with the rest', async () => {
    mocks.record.mockRejectedValueOnce(new Error('boom'));
    await expect(revalueAllNetWorth(NOW.getTime() + 60_000, NOW)).resolves.toEqual({
      accounts: 3, revalued: 2, failed: 1, deferred: 0,
    });
    expect(console.error).toHaveBeenCalledOnce();
  });

  it('starts no account past the deadline and reports the rest deferred', async () => {
    mocks.record.mockImplementation(async () => {
      vi.advanceTimersByTime(40_000);
    });
    await expect(revalueAllNetWorth(NOW.getTime() + 60_000, NOW)).resolves.toEqual({
      accounts: 3, revalued: 2, failed: 0, deferred: 1,
    });
    expect(mocks.record.mock.calls.map(([userId]) => userId)).toEqual(['a', 'b']);
  });
});
