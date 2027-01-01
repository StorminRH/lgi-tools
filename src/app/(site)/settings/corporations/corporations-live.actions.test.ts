import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { CorporationsResponse } from '@/features/owned-structures/api-contract';
import type { SharingChanged } from './corp-sharing-card';
import type { CorporationsView } from './corporations-view';
import { CorporationsLive } from './corporations-live';

const rt = await vi.hoisted(async () =>
  (await import('@/lib/__tests__/hook-runtime')).createHookRuntime(),
);
const h = vi.hoisted(() => ({
  identity: { userId: 'pilot', characterId: 10 },
  refresh: vi.fn(),
  read: vi.fn(),
}));

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...rt.react }));
vi.mock('@/components/use-live-dataset', () => ({ useLiveDataset: h.read }));
vi.mock('@/features/owned-structures/use-corp-structures-live', () => ({ refreshCorpStructures: h.refresh }));
vi.mock('@/platform/auth/components/AuthProvider', () => ({ useAuth: () => ({ loading: false }) }));
vi.mock('@/platform/auth/read-identity', () => ({
  useReadIdentity: () => h.identity,
  isCurrentReadIdentity: (owner: unknown) => owner === h.identity,
  sameReadIdentity: (a: unknown, b: unknown) => a === b,
}));
vi.mock('./corp-sharing-card', () => ({ CorpSharingCard: () => null }));

function summary(structureCount: number, sharing: 'on' | 'off'): CorporationsResponse {
  return {
    refreshing: false,
    corporations: [{
      corporationId: 42, corporationName: 'Fleet', canManageSharing: true,
      structureAccess: 'manage', structureCount, sharing,
    }],
  };
}

function draw() {
  const tree = rt.render(CorporationsLive, {
    initial: { response: summary(1, 'off'), owner: h.identity, needsRefresh: false, readAt: 1 },
  }) as ReactElement<{
    children: [
      ReactElement<{ onChanged: SharingChanged; directorCorps: CorporationsView['directorCorps'] }>,
      ReactElement<{ view: CorporationsView }>,
    ];
  }>;
  const [card, memberships] = tree.props.children;
  return {
    save: card.props.onChanged,
    checked: card.props.directorCorps[0]?.sharingEnabled,
    row: memberships.props.view.memberships[0],
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  h.read.mockReturnValue({ response: summary(1, 'off'), liveKey: '' });
});

afterEach(() => rt.unmount());

test('a saved toggle survives a count refresh during the write until its own read lands', () => {
  const original = draw();
  h.read.mockReturnValue({ response: summary(2, 'off'), liveKey: '' });
  expect(draw().row?.structureCount).toBe(2);
  original.save(42, true);
  const saved = draw();
  expect(saved.checked).toBe(true);
  expect(saved.row).toMatchObject({ structureCount: 2, sharingLabel: 'Sharing on' });
  expect(h.refresh).toHaveBeenCalledOnce();
  const savedKey = h.read.mock.lastCall![1];
  expect(savedKey).toBeTruthy();
  h.read.mockReturnValue({ response: summary(3, 'off'), liveKey: '' });
  expect(draw().checked).toBe(true);
  h.read.mockReturnValue({ response: summary(4, 'off'), liveKey: savedKey });
  expect(draw()).toMatchObject({ checked: false, row: { structureCount: 4, sharingLabel: 'Sharing off' } });
});

test('ignores a save completing under a replaced session', () => {
  const original = draw();
  h.identity = { ...h.identity };
  original.save(42, true);
  expect(draw().checked).toBe(false);
  expect(h.refresh).not.toHaveBeenCalled();
});

test('asks the live reader to recheck unverified affiliations, even with fresh counts', () => {
  draw();
  const cold = h.read.mock.lastCall![2];
  const empty = { corporations: [], refreshing: false };
  expect(cold(empty)).toBe(false);
  expect(cold({ ...empty, affiliationsPending: true })).toBe(true);
  expect(cold({ ...summary(4, 'on'), affiliationsPending: true })).toBe(true);
});
