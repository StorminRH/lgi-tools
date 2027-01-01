import { beforeEach, expect, test, vi } from 'vitest';
import { boardFreshnessEndpoint } from '@/composition/board/api-contract';
import type { getBoardFreshnessOnView } from '@/composition/board/board-view';
import { GET } from './route';

const h = vi.hoisted(() => ({
  user: vi.fn<() => Promise<string | null>>(),
  check: vi.fn<typeof getBoardFreshnessOnView>(),
  emit: vi.fn(),
}));

vi.mock('@/composition/session', () => ({ getCurrentUserId: h.user }));
vi.mock('@/composition/board/board-view', () => ({ getBoardFreshnessOnView: h.check }));
vi.mock('@/data/telemetry/usage-events', () => ({ emitUsageEvent: h.emit }));

beforeEach(() => {
  vi.resetAllMocks();
});

test('requires a session before reading the roster', async () => {
  h.user.mockResolvedValue(null);
  expect((await GET()).status).toBe(401);
  expect(h.check).not.toHaveBeenCalled();
});

test.each([true, false, 'paused'] as const)('returns only the refresh state %s for the signed-in account', async (state) => {
  h.user.mockResolvedValue('pilot');
  h.check.mockResolvedValue(state);
  const response = await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(boardFreshnessEndpoint.responses[200].schema.parse(await response.json())).toBe(state);
  expect(h.check).toHaveBeenCalledExactlyOnceWith('pilot', {});
  expect(h.emit).toHaveBeenCalledWith('cost-metrics', {
    action: 'owned_data_read',
    metadata: expect.objectContaining({
      endpoint: '/api/account/board/freshness', returned: 0, refreshing: state, outcome: 'succeeded',
    }),
  });
});
