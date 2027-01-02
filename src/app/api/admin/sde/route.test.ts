import { beforeEach, expect, it, vi } from 'vitest';
import { adminSessionFixture, sessionFixture } from '@/composition/__tests__/session-fixture';
import type { BetterAuthSession } from '@/composition/route-guards';
import { capabilityOutcomeMock, recordedCapabilityOutcomes } from '@/lib/__tests__/capability-outcomes';
import { postForm, postJson } from '@/lib/__tests__/route-requests';
import { maxDuration, POST } from './route';

const mocks = vi.hoisted(() => ({
  session: vi.fn<() => Promise<BetterAuthSession | null>>(),
  run: vi.fn(),
}));
const metrics = capabilityOutcomeMock();
vi.mock('@/composition/session', () => ({ getFullSession: mocks.session, getStoredSession: mocks.session }));
vi.mock('@/composition/pipelines/sde-admin', () => ({ runAdminSde: mocks.run }));
vi.mock('@/data/telemetry/usage-events', () => ({ emitUsageEvent: vi.fn() }));
vi.mock('@/data/telemetry/cost-metrics', () => ({
  emitCostMetric: (action: string, metadata: Record<string, unknown>) => metrics(action, metadata),
}));

const route = '/api/admin/sde';
const retry = { action: 'retry', generation: '7' };
const rollback = { action: 'rollback', generation: '7', previous: '20261217T111834Z' };

beforeEach(() => {
  metrics.mockClear();
  mocks.run.mockReset();
  mocks.session.mockResolvedValue(adminSessionFixture());
});

it('blocks signed-out, non-admin and cross-origin rollback attempts', async () => {
  mocks.session.mockResolvedValueOnce(null).mockResolvedValueOnce(sessionFixture());
  expect((await POST(postForm(route, rollback))).status).toBe(403);
  expect((await POST(postForm(route, rollback))).status).toBe(403);
  const crossOrigin = postForm(route, rollback);
  crossOrigin.headers.set('origin', 'https://untrusted.example');
  expect((await POST(crossOrigin)).status).toBe(403);
  expect(mocks.run).not.toHaveBeenCalled();
});

it('rejects a missing identity, invalid command or non-form input before running any work', async () => {
  const invalid: Record<string, string>[] = [
    { action: 'retry' },
    { ...retry, generation: '-1' },
    { ...retry, action: 'force' },
    { ...rollback, action: 'retry' },
    { ...rollback, previous: '' },
    { ...rollback, previous: 'invalid' },
    { ...retry, action: 'rollback' },
  ];
  for (const fields of invalid) {
    expect((await POST(postForm(route, fields))).status).toBe(400);
  }
  expect((await POST(postJson(route, retry))).status).toBe(400);
  expect(mocks.run).not.toHaveBeenCalled();
});

it('does not expose a lock or database error in the redirect or capability metrics', async () => {
  mocks.run.mockRejectedValue(new Error('sensitive database query'));
  const response = await POST(postForm(route, rollback));
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('http://localhost:3000/admin/health?sde=failed#sde');
  expect(recordedCapabilityOutcomes(metrics)).toEqual([{ outcome: 'unexpected', code: 'sde_failed' }]);
  expect(JSON.stringify(metrics.mock.calls)).not.toContain('sensitive database query');
});

it('distinguishes a completed rollback awaiting cache expiry from a failed operation', async () => {
  mocks.run.mockResolvedValue('expiry-pending');
  const response = await POST(postForm(route, rollback));
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('http://localhost:3000/admin/health?sde=expiry-pending#sde');
  expect(recordedCapabilityOutcomes(metrics)).toEqual([
    { outcome: 'dependency_unavailable', code: 'sde_expiry_pending' },
  ]);
});

it.each(['20261217T111834Z', 'zip', '3857798'])('binds rollback to generation and predecessor %s', async previous => {
  expect(maxDuration).toBe(300);
  mocks.run.mockResolvedValue('rolled-back');
  const command = { ...rollback, previous };
  const response = await POST(postForm(route, command));
  expect(mocks.run).toHaveBeenCalledExactlyOnceWith(command);
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('http://localhost:3000/admin/health?sde=rolled-back#sde');
});

it.each([
  ['up-to-date', 'succeeded', 'ok'],
  ['reingested', 'succeeded', 'ok'],
  ['held', 'succeeded', 'ok'],
  ['busy', 'conflict', 'sde_busy'],
  ['stale', 'conflict', 'sde_stale'],
  ['remote-unreachable', 'dependency_unavailable', 'sde_unavailable'],
  ['failed', 'unexpected', 'sde_failed'],
])('redirects after %s and records the actual outcome', async (status, outcome, code) => {
  mocks.run.mockResolvedValue(status);
  const response = await POST(postForm(route, retry));
  expect(mocks.run).toHaveBeenCalledExactlyOnceWith({ ...retry, previous: undefined });
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe(`http://localhost:3000/admin/health?sde=${status}#sde`);
  expect(recordedCapabilityOutcomes(metrics)).toEqual([{ outcome, code }]);
});
