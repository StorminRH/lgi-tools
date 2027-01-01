import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { sessionFixture } from '@/composition/__tests__/session-fixture';
import { buildDemoBoard, FIXTURE_NOW } from '@/composition/board/demo-board';
import type { getBoardFirstDraw } from '@/composition/board/board-view';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import type { BoardSeed } from './board/use-board-live';
import { HomeDashboard } from './HomeDashboard';

const h = vi.hoisted(() => ({
  session: vi.fn(),
  getBoardFirstDraw: vi.fn<typeof getBoardFirstDraw>(),
  requestNow: vi.fn(),
  emitUsageEvent: vi.fn(),
  rethrow: vi.fn(),
}));

vi.mock('@/composition/session', () => ({ getFullSession: h.session }));
vi.mock('@/composition/board/board-view', () => ({ getBoardFirstDraw: h.getBoardFirstDraw }));
vi.mock('@/lib/request-now', () => ({ requestNow: h.requestNow }));
vi.mock('@/data/telemetry/usage-events', () => ({ emitUsageEvent: h.emitUsageEvent }));
vi.mock('next/navigation', () => ({ unstable_rethrow: h.rethrow }));
vi.mock('./board/HomeSignedInBoard', () => ({ HomeSignedInBoard: () => null }));
vi.mock('./board/BoardSkeleton', () => ({ BoardSkeleton: () => null }));
vi.mock('./HomeHero', () => ({ HomeHero: () => null }));
vi.mock('./SignedInFold', () => ({ SignedInFold: () => null }));

const session = sessionFixture({ user: { id: 'pilot-user' }, characterId: 90_000_012 });
const board = buildDemoBoard(FIXTURE_NOW, 'full');

// Resolve only the async child inside the board's Suspense boundary.
type BoardSlot = ReactElement<object, () => Promise<ReactElement<{ seed?: BoardSeed }>>>;
async function readSeed() {
  const dashboard = HomeDashboard({}) as ReactElement<{
    children: [ReactNode, ReactNode, ReactElement<{ children: ReactElement<{ children: BoardSlot }> }>];
  }>;
  const slot = dashboard.props.children[2].props.children.props.children;
  return (await slot.type()).props.seed;
}

beforeEach(() => {
  vi.resetAllMocks();
  h.session.mockResolvedValue(session);
  h.requestNow.mockResolvedValue(FIXTURE_NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
});

test.each([
  { due: [], needsRefresh: false },
  { due: ['sheet'], needsRefresh: true },
  { due: undefined, needsRefresh: true },
])('seeds the authenticated pilot and marks refresh work for $due', async ({ due, needsRefresh }) => {
  h.getBoardFirstDraw.mockImplementation(async (_userId, metrics) => {
    metrics.dueDatasets = due;
    return board;
  });
  const seed = await readSeed();
  expect(h.getBoardFirstDraw).toHaveBeenCalledExactlyOnceWith('pilot-user', { dueDatasets: due });
  expect(seed).toEqual({
    owner: { userId: 'pilot-user', characterId: 90_000_012 },
    response: board,
    readAt: FIXTURE_NOW,
    needsRefresh,
  });
  expect(h.emitUsageEvent).toHaveBeenCalledWith('cost-metrics', {
    action: 'owned_data_read',
    metadata: expect.objectContaining({
      endpoint: '/api/account/board', source: 'page', outcome: 'succeeded',
      returned: board.characters.length, refreshing: false,
    }),
  });
});

test('skips private reads for a signed-out visitor or a session without an active pilot', async () => {
  h.session.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...session, characterId: null });
  expect(await readSeed()).toBeUndefined();
  expect(await readSeed()).toBeUndefined();
  expect(h.getBoardFirstDraw).not.toHaveBeenCalled();
  expect(h.requestNow).not.toHaveBeenCalled();
  expect(h.emitUsageEvent).not.toHaveBeenCalled();
});

test('a failed board read leaves the client free to load its own copy', async () => {
  const log = silenceConsolePrefixes('error', ['Initial board unavailable']);
  const error = new Error('store offline');
  h.getBoardFirstDraw.mockRejectedValueOnce(error);
  expect(await readSeed()).toBeUndefined();
  expect(h.rethrow).toHaveBeenCalledWith(error);
  expect(log).toHaveBeenCalledWith('Initial board unavailable', error);
  expect(h.requestNow).not.toHaveBeenCalled();
});

test('propagates Next control flow instead of swallowing it as a data error', async () => {
  const signal = new Error('request suspended');
  h.session.mockRejectedValueOnce(signal);
  h.rethrow.mockImplementationOnce((error) => { throw error; });
  await expect(readSeed()).rejects.toBe(signal);
  expect(h.getBoardFirstDraw).not.toHaveBeenCalled();
});
