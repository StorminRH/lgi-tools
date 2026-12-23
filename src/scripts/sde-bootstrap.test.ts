import { beforeEach, expect, it, vi } from 'vitest';
import { SdeContractError } from '@/data/eve-data/sde-contract-error';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import type { PostgresJsDb } from '@/lib/db-types';
import { bootstrapSde } from './sde-bootstrap';

const { refreshSde, resolveAllTrees, hasSdeData, ensureSdeAssets } = vi.hoisted(() => ({
  refreshSde: vi.fn(), resolveAllTrees: vi.fn(), hasSdeData: vi.fn(), ensureSdeAssets: vi.fn(),
}));
vi.mock('@/composition/pipelines/sde-publication', () => ({ ensureSdeAssets }));
vi.mock('@/composition/pipelines/sde-refresh', () => ({ refreshSde }));
vi.mock('@/data/eve-data/sde-state', () => ({ hasSdeData }));
vi.mock('@/db/sde-session', () => ({ withSdeWrite: (db: unknown, work: (tx: unknown) => unknown) => work(db) }));
vi.mock('@/data/eve-data/tree-resolver', () => ({ resolveAllTrees }));

const db = {} as PostgresJsDb;

beforeEach(() => {
  vi.clearAllMocks();
  hasSdeData.mockResolvedValue(true);
});

it.each(['deferred', 'up-to-date', 'acknowledged', 'remote-unreachable'])(
  'still checks for a tree algorithm change when the SDE decision is %s',
  async status => {
    refreshSde.mockResolvedValue({ status, storedVersion: '100', remoteVersion: '100' });
    resolveAllTrees.mockResolvedValue({ skipped: true });
    expect(await bootstrapSde(db)).toMatchObject({ status, resolve: { skipped: true } });
    expect(refreshSde).toHaveBeenCalledWith(db, { policy: 'if-incomplete' });
    expect(resolveAllTrees).toHaveBeenCalledExactlyOnceWith(db);
    expect(ensureSdeAssets).toHaveBeenCalledExactlyOnceWith(db);
    expect(resolveAllTrees).toHaveBeenCalledBefore(ensureSdeAssets);
  },
);

it('leaves the tree rebuild to the pipeline on a full import', async () => {
  refreshSde.mockResolvedValue({ status: 'reingested', summary: { seed: { inserted: 1 } } });
  expect(await bootstrapSde(db)).toMatchObject({ status: 'reingested', summary: { seed: { inserted: 1 } } });
  expect(resolveAllTrees).not.toHaveBeenCalled();
  expect(ensureSdeAssets).not.toHaveBeenCalled();
});

it('does not resolve partial data when bootstrap cannot reach the manifest', async () => {
  refreshSde.mockResolvedValue({ status: 'remote-unreachable' });
  hasSdeData.mockResolvedValue(false);
  await expect(bootstrapSde(db)).rejects.toThrow('incomplete database');
  expect(resolveAllTrees).not.toHaveBeenCalled();
  expect(ensureSdeAssets).not.toHaveBeenCalled();
});

it('still checks trees and assets when a complete installation gets a malformed manifest', async () => {
  const warn = silenceConsolePrefixes('warn', ['[sde]']);
  try {
    refreshSde.mockRejectedValueOnce(new SdeContractError('Invalid SDE release manifest'));
    resolveAllTrees.mockResolvedValue({ skipped: false });
    expect(await bootstrapSde(db)).toMatchObject({ status: 'check-failed', resolve: { skipped: false } });
    expect(ensureSdeAssets).toHaveBeenCalledExactlyOnceWith(db);
    expect(warn).toHaveBeenCalledOnce();
  } finally {
    warn.mockRestore();
  }
});

it('reports a failed import on an incomplete database', async () => {
  const failure = new SdeContractError('Invalid SDE release manifest');
  refreshSde.mockRejectedValueOnce(failure);
  hasSdeData.mockResolvedValue(false);
  await expect(bootstrapSde(db)).rejects.toBe(failure);
  expect(resolveAllTrees).not.toHaveBeenCalled();
});
