import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { postJson } from '@/lib/__tests__/route-requests';
import { setFailureSink } from '@/lib/failure-report';

const h = vi.hoisted(() => ({ alert: vi.fn() }));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/alerts', () => ({ alertJobStopped: h.alert }));

import { POST } from './route';

const SECRET = 'svc-secret';
const ROUTE = '/api/internal/failure-report';
const AUTHORIZED = { authorization: `Bearer ${SECRET}` };
const REPORT = {
  scope: 'convex:map-chain-purge', step: 'run', attempts: 3,
  service: null, errorClass: 'MAP_TOO_LARGE', reason: 'Refused with MAP_TOO_LARGE', retryable: true,
};
const sink = vi.fn(async () => undefined);

beforeEach(() => {
  vi.stubEnv('CONVEX_SERVICE_SECRET', SECRET);
  h.alert.mockReset().mockResolvedValue(undefined);
  sink.mockClear();
  setFailureSink(sink);
});

afterEach(() => {
  setFailureSink(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('stores a report from Convex and alerts only when the job has stopped', async () => {
  expect((await POST(postJson(ROUTE, { ...REPORT, stopped: false }, AUTHORIZED))).status).toBe(204);
  expect(sink).toHaveBeenCalledExactlyOnceWith(REPORT);
  expect(h.alert).not.toHaveBeenCalled();

  expect((await POST(postJson(ROUTE, { ...REPORT, stopped: true }, AUTHORIZED))).status).toBe(204);
  expect(h.alert).toHaveBeenCalledExactlyOnceWith({
    job: 'Map chain purge', reason: REPORT.reason, attempts: 3, retryable: true,
  });
});

test('says so when the alert cannot be sent, after storing the report', async () => {
  const errors = silenceConsolePrefixes('error', ['[convex:map-chain-purge] stopped alert failed']);
  h.alert.mockRejectedValue(new Error('discord down'));
  expect((await POST(postJson(ROUTE, { ...REPORT, stopped: true }, AUTHORIZED))).status).toBe(502);
  expect(sink).toHaveBeenCalledOnce();
  expect(errors).toHaveBeenCalledOnce();
});

test('refuses a wrong bearer and anything beyond the report fields', async () => {
  expect((await POST(postJson(ROUTE, { ...REPORT, stopped: false }, { authorization: 'Bearer nope' }))).status).toBe(401);
  for (const body of [
    { ...REPORT, stopped: false, message: 'raw error text' },
    { ...REPORT, stopped: false, scope: 'Not a scope' },
    { ...REPORT, stopped: false, reason: 'x'.repeat(201) },
    { ...REPORT, stopped: false, service: 'https://example.com/?token=example' },
    { ...REPORT, stopped: false, errorClass: 'token=example' },
  ]) {
    expect((await POST(postJson(ROUTE, body, AUTHORIZED))).status).toBe(400);
  }
  expect(sink).not.toHaveBeenCalled();
});
