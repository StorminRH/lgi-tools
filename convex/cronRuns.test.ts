// @vitest-environment edge-runtime
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CONVEX_JOBS, type ConvexJobName } from '@/data/job-runs/convex-jobs';
import { convexJobRunsDoor } from '@/data/job-runs/convex-doors';
import { failureReportSchema } from '@/data/telemetry/api-contract';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { internal } from './_generated/api';
import crons from './crons';
import { RETRY_DELAYS_MS } from './cronRuns';
import schema from './schema';
import { scheduledFunctionsNamed, type Chain } from './__tests__/convexTest.setup';
import { modules } from './__tests__/modules.setup';

const JOB: ConvexJobName = 'convex:sync-engine-retention';
const NOW = Date.UTC(2026, 11, 23, 12);
const SECRET = 'svc-secret';

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv('SITE_URL', 'https://app.test');
  vi.stubEnv('CONVEX_SERVICE_SECRET', SECRET);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Two rows with one key: the runner's own lookup of the first makes the job's nested read throw. */
async function seedPoisonedSync(t: Chain): Promise<void> {
  await t.run(async (ctx) => {
    for (let copy = 0; copy < 2; copy += 1) {
      await ctx.db.insert('locationSync', {
        userId: 'user-1', runId: copy, jobId: null, minExpiresAt: null,
        syncedCharacterIds: [], coveredCharacterIds: [], lastFinishedAt: null,
      });
    }
    await ctx.db.insert('syncPresence', { dataset: 'characterLocation', userId: 'user-0', lastSeenAt: 0 });
    await ctx.db.insert('syncPresence', { dataset: 'characterLocation', userId: 'user-1', lastSeenAt: 1 });
  });
}

function stubApp(status = 204) {
  const app = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status }));
  vi.stubGlobal('fetch', app);
  return app;
}

const latest = (t: Chain) => t.query(internal.cronRuns.latest, {});
const presence = (t: Chain) => t.run((ctx) => ctx.db.query('syncPresence').collect());

test('every Convex cron runs through the runner at the interval the dashboard expects', () => {
  const declared = Object.entries(crons.crons).map(([identifier, cron]) => ({
    identifier, name: cron.name, args: cron.args, schedule: cron.schedule,
  }));
  expect(declared).toEqual(CONVEX_JOBS.map(({ name, label, everyHours }) => ({
    identifier: label.toLowerCase(),
    name: 'cronRuns:run',
    args: [{ job: name }],
    schedule: { type: 'interval', hours: everyHours },
  })));
  const hourly = Math.min(...CONVEX_JOBS.map(({ everyHours }) => everyHours));
  expect(RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0)).toBeLessThan(hourly * 3_600_000);
});

test('each job runs and is recorded as finished', async () => {
  const t = convexTest(schema, modules);
  for (const { name } of CONVEX_JOBS) await t.mutation(internal.cronRuns.run, { job: name });
  const runs = await latest(t);
  expect(runs).toEqual(CONVEX_JOBS.map(({ name }) => ({
    job: name, startedAt: NOW, failedAttempts: 0, reason: null, retryAt: null,
  })));
  expect(convexJobRunsDoor.response.parse(runs)).toEqual(runs);
});

test('a failed job loses only its own writes, is reported, and is tried twice more before it stops', async () => {
  const app = stubApp();
  silenceConsolePrefixes('error', [`[${JOB}] run failed`]);
  const t = convexTest(schema, modules);
  await seedPoisonedSync(t);

  await t.mutation(internal.cronRuns.run, { job: JOB });
  expect(await presence(t)).toHaveLength(2);
  expect(await latest(t)).toEqual([{
    job: JOB, startedAt: NOW, failedAttempts: 1, reason: 'Unexpected Error', retryAt: NOW + RETRY_DELAYS_MS[0],
  }]);

  await t.finishAllScheduledFunctions(vi.runAllTimers);

  expect(await latest(t)).toEqual([{
    job: JOB, startedAt: NOW + RETRY_DELAYS_MS[0] + RETRY_DELAYS_MS[1], failedAttempts: 3, reason: 'Unexpected Error', retryAt: null,
  }]);
  const reports = app.mock.calls.map(([url, init]) => ({ url, body: failureReportSchema.parse(JSON.parse(init.body as string)) }));
  expect(reports.map(({ body }) => [body.scope, body.attempts, body.stopped])).toEqual([
    [JOB, 1, false], [JOB, 2, false], [JOB, 3, true],
  ]);
  expect(reports[0]!.url).toBe('https://app.test/api/internal/failure-report');
  expect(new Headers(app.mock.calls[0]![1].headers).get('authorization')).toBe(`Bearer ${SECRET}`);
});

test('a job that stays broken alerts once a day, not on every run', async () => {
  const app = stubApp();
  silenceConsolePrefixes('error', [`[${JOB}] run failed`]);
  const t = convexTest(schema, modules);
  await seedPoisonedSync(t);
  const runAfter = async (hours: number) => {
    vi.setSystemTime(NOW + hours * 3_600_000);
    await t.mutation(internal.cronRuns.run, { job: JOB });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  const alerts = () => app.mock.calls.filter(([, init]) => JSON.parse(init.body as string).stopped).length;
  await runAfter(0);
  expect(alerts()).toBe(1);
  await runAfter(1);
  expect(alerts()).toBe(1);
  await runAfter(24);
  expect(alerts()).toBe(2);
});

test.each([['the app is down', 500], ['Discord did not take it', 502]])('an alert that was not delivered because %s is sent again on the next failure', async (_label, status) => {
  silenceConsolePrefixes('error', [`[${JOB}] run failed`, '[failure-report] send failed']);
  const t = convexTest(schema, modules);
  await seedPoisonedSync(t);
  const fail = async (hours: number, app: ReturnType<typeof stubApp>) => {
    vi.setSystemTime(NOW + hours * 3_600_000);
    await t.mutation(internal.cronRuns.run, { job: JOB });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    return app.mock.calls.filter(([, init]) => JSON.parse(init.body as string).stopped).length;
  };
  expect(await fail(0, stubApp(status))).toBe(1);
  expect(await fail(1, stubApp())).toBe(1);
  expect(await fail(2, stubApp())).toBe(0);
});

test('an undelivered alert does not take back a later stamp', async () => {
  const t = convexTest(schema, modules);
  await t.run((ctx) => ctx.db.insert('cronRuns', {
    job: JOB, startedAt: NOW, failedAttempts: 3, reason: 'Unexpected Error', retryAt: null, alertedAt: NOW,
  }));
  const stamp = () => t.run(async (ctx) => (await ctx.db.query('cronRuns').collect())[0]?.alertedAt);
  await t.mutation(internal.cronRuns.clearAlert, { job: JOB, alertedAt: NOW - 1 });
  await t.mutation(internal.cronRuns.clearAlert, { job: 'convex:unknown', alertedAt: NOW });
  expect(await stamp()).toBe(NOW);
  await t.mutation(internal.cronRuns.clearAlert, { job: JOB, alertedAt: NOW });
  expect(await stamp()).toBeNull();
});

test('a retry that succeeds clears the failure', async () => {
  stubApp();
  silenceConsolePrefixes('error', [`[${JOB}] run failed`]);
  const t = convexTest(schema, modules);
  await seedPoisonedSync(t);
  await t.mutation(internal.cronRuns.run, { job: JOB });
  await t.run(async (ctx) => {
    const [first] = await ctx.db.query('locationSync').collect();
    await ctx.db.delete(first!._id);
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await latest(t)).toMatchObject([{ failedAttempts: 0, reason: null, retryAt: null }]);
  expect(await presence(t)).toEqual([]);
  expect(await scheduledFunctionsNamed(t, 'cronRuns')).toHaveLength(1);
});

test('a report the app does not take, or that cannot be sent, is only logged', async () => {
  const errors = silenceConsolePrefixes('error', ['[failure-report] send failed']);
  const t = convexTest(schema, modules);
  const report = {
    scope: JOB, step: 'run', attempts: 1, alertedAt: null,
    service: null, errorClass: 'Error', reason: 'Unexpected Error', retryable: true,
  };
  stubApp(500);
  await t.action(internal.failureReports.send, report);
  vi.stubEnv('SITE_URL', undefined);
  await t.action(internal.failureReports.send, report);
  expect(errors).toHaveBeenCalledTimes(2);
});

test('the job runs door answers only the app', async () => {
  const t = convexTest(schema, modules);
  await t.mutation(internal.cronRuns.run, { job: JOB });
  const ask = (authorization: string) =>
    t.fetch(convexJobRunsDoor.path, { method: 'POST', headers: { authorization }, body: '{}' });
  expect((await ask('Bearer nope')).status).toBe(401);
  const answer = await ask(`Bearer ${SECRET}`);
  expect(convexJobRunsDoor.response.parse(await answer.json())).toMatchObject([{ job: JOB, reason: null }]);
});
