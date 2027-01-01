import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { CorporationSummary } from '@/features/owned-structures/api-contract';

const live = vi.hoisted(() => ({ corps: null as CorporationSummary[] | null }));
vi.mock('@/features/owned-structures/use-corp-structures-live', () => ({ refreshCorpStructures: vi.fn() }));
vi.mock('@/components/use-live-dataset', () => ({
  useLiveDataset: () => ({ response: live.corps ? { corporations: live.corps } : null }),
}));
vi.mock('@/platform/auth/components/AuthProvider', () => ({ useAuth: () => ({ loading: true }) }));
vi.mock('./corp-sharing-card', () => ({
  CorpSharingCard: ({ directorCorps }: { directorCorps: { corporationName: string }[] }) =>
    createElement('div', null, `Sharing: ${directorCorps.map((corp) => corp.corporationName).join(', ')}`),
}));

import { CorporationsLive } from './corporations-live';

const corp = (corporationId: number, over: Partial<CorporationSummary> = {}): CorporationSummary => ({
  corporationId,
  corporationName: `Corp ${corporationId}`,
  structureAccess: 'manage',
  canManageSharing: true,
  sharing: 'on',
  structureCount: 4,
  ...over,
});

const render = (initial: CorporationSummary[]) => renderToStaticMarkup(createElement(CorporationsLive, {
  initial: {
    owner: { userId: 'user-a', characterId: 10 },
    response: { corporations: initial, refreshing: false },
    readAt: 0,
    needsRefresh: false,
  },
}));

beforeEach(() => {
  live.corps = null;
});

test('draws the server render until the live read lands, then the newer memberships', () => {
  expect(render([])).toContain('No corporation memberships known yet');
  const first = render([corp(1)]);
  expect(first).toContain('Corp 1');
  expect(first).toContain('Sharing: Corp 1');
  expect(first).toContain('Director');
  expect(first).toContain('4 structures');

  live.corps = [corp(1, { canManageSharing: false, structureAccess: 'use', sharing: 'off' }), corp(2)];
  const streamed = render([corp(1)]);
  expect(streamed).toContain('Corp 2');
  expect(streamed).toContain('Sharing: Corp 2');
  expect(streamed).toContain('Sharing off');
});
