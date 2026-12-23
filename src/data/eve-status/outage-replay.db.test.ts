import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { esiPassThrough, isDue, storedRow, STATUS_KEY } from '@/data/esi-store';
import { __resetEsiGateForTests, __setScoreboardForTests, EsiServerError } from '@/platform/esi';
import { esiPausedFor } from '@/platform/esi/maintenance';
import { esiJsonPostInit } from '@/platform/esi/request-init';
import { createMemoryScoreboard } from '@/platform/esi/scoreboard/memory';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { PAUSED_RECHECK_MAX_MS } from '@/lib/live-dataset';
import { refreshServerStatusOnView } from './refresh';

/**
 * Replays an unscheduled ESI outage against the real store and gate with a
 * fake clock and a fake ESI, and counts the calls that go out. One scoreboard
 * stands for the state every instance shares.
 */
const harness = await createDbTestHarness({
  schema: 'test_esi_outage_replay',
  tables: ['esi_responses'],
  steerDbProxy: true,
  resetBetweenTests: 'delete',
});

const START = Date.parse('2026-12-22T18:50:00Z');
const ONLINE = { players: 20_000, server_version: '1', start_time: '2026-12-22T11:03:21Z' };
const fetchMock = vi.fn<(url: string) => Promise<Response>>();

const maintenance = () => new Response('{"error":"ESI is currently in maintenance mode. Please try again later."}', { status: 503 });
const online = () => Response.json(ONLINE, { headers: { ETag: '"online"' } });
const calls = (part: string) => fetchMock.mock.calls.filter(([url]) => String(url).includes(part)).length;
const names = (interactive = false) =>
  esiPassThrough('/universe/names/', undefined, esiJsonPostInit([1]), interactive ? { interactive: true } : undefined);
const wait = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);
const tabs = (count: number) => Promise.all(Array.from({ length: count }, () => refreshServerStatusOnView()));

describe.skipIf(!harness.reachable)('an unscheduled ESI outage', () => {
  let warn: ReturnType<typeof silenceConsolePrefixes>;

  beforeEach(() => {
    __resetEsiGateForTests();
    __setScoreboardForTests(createMemoryScoreboard());
    vi.useFakeTimers({ toFake: ['Date'], now: START });
    vi.stubGlobal('fetch', fetchMock.mockReset());
    vi.spyOn(console, 'info').mockImplementation(() => {});
    warn = silenceConsolePrefixes('warn', ['[esi]']);
  });

  afterEach(() => {
    warn.mockRestore();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    __resetEsiGateForTests();
  });

  it('shares one status call between simultaneous tabs, healthy or not', async () => {
    fetchMock.mockImplementation(async () => online());
    await tabs(20);
    expect(calls('/status')).toBe(1);
    expect((await storedRow(STATUS_KEY))?.body).toMatchObject({ status: { state: 'online' } });

    wait(31);
    fetchMock.mockImplementation(async () => maintenance());
    await tabs(20);
    expect(calls('/status')).toBe(2);
  });

  it('holds background calls through the outage, checks once a minute and resumes within a minute of recovery', async () => {
    let down = true;
    fetchMock.mockImplementation(async (url) => (down ? maintenance() : String(url).includes('/status') ? online() : Response.json([])));

    let refused = 0;
    for (let second = 0; second < 600; second += 10) {
      await tabs(5);
      await names().catch((error: unknown) => {
        expect(error).toMatchObject({ reason: 'maintenance' });
        refused += 1;
      });
      wait(10);
    }
    expect(refused).toBe(60);
    expect(calls('/universe/names')).toBe(0);
    expect(calls('/status')).toBeLessThanOrEqual(11);
    // What is due stays due: the pause never makes an expired answer look current.
    expect(await isDue([STATUS_KEY])).toBe(true);

    down = false;
    const before = calls('/status');
    let seconds = 0;
    while ((await esiPausedFor()) !== null) {
      await tabs(5);
      wait(10);
      seconds += 10;
      expect(seconds).toBeLessThanOrEqual(70);
    }
    expect(calls('/status')).toBe(before + 1);
    expect((await names()).status).toBe(200);
    expect((await storedRow(STATUS_KEY))?.body).toMatchObject({ status: { state: 'online' } });
  });

  it('checks for recovery a minute after the check that paused, not a whole cooldown after one that asked nothing', async () => {
    fetchMock.mockImplementation(async () => maintenance());
    await tabs(1);
    for (const seconds of [31, 20]) {
      wait(seconds);
      await tabs(1);
      expect(calls('/status')).toBe(1);
    }
    wait(10);
    await tabs(1);
    expect(calls('/status')).toBe(2);
  });

  it('confirms an outage whose bare 503s expire within seconds, however busy the site', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 503, headers: { 'Cache-Control': 'max-age=5' } }));
    for (let second = 0; second <= 35; second += 5) {
      await tabs(5);
      wait(5);
    }
    expect(calls('/status')).toBe(2);
    expect(await esiPausedFor()).not.toBeNull();
  });

  it('stays paused until the next check when ESI gives its 503 a long life', async () => {
    fetchMock.mockImplementation(async () => new Response('{"error":"maintenance mode"}', { status: 503, headers: { 'Cache-Control': 'max-age=900' } }));
    await tabs(1);
    wait(899);
    await tabs(1);
    expect(calls('/status')).toBe(1);
    expect(await esiPausedFor()).not.toBeNull();

    fetchMock.mockImplementation(async () => online());
    wait(2);
    await tabs(1);
    expect(await esiPausedFor()).toBeNull();
  });

  it.each([200, 239, 900])('still holds a lone page that asked just before the next check was due, with a 503 kept %i seconds', async (life) => {
    fetchMock.mockImplementation(async () => new Response('{"error":"maintenance mode"}', { status: 503, headers: { 'Cache-Control': `max-age=${life}` } }));
    await tabs(1);
    wait(life - 1);
    await tabs(1);
    expect(calls('/status')).toBe(1);

    wait(PAUSED_RECHECK_MAX_MS / 1000 + 5);
    expect(await esiPausedFor()).not.toBeNull();
    await tabs(1);
    expect(calls('/status')).toBe(2);
    expect(await esiPausedFor()).not.toBeNull();
  });

  it('leaves the daily window to its own halt, and pauses only when the outage runs past it', async () => {
    fetchMock.mockImplementation(async () => maintenance());
    vi.setSystemTime(Date.parse('2026-12-22T10:55:00Z'));
    await tabs(1);
    expect(await esiPausedFor()).toBeNull();
    wait(31);
    await tabs(1);
    expect(await esiPausedFor()).toBeNull();
    expect((await storedRow(STATUS_KEY))?.body).toMatchObject({ halt: { haltUntil: Date.parse('2026-12-22T11:30:00Z') } });

    vi.setSystemTime(Date.parse('2026-12-22T11:30:01Z'));
    await tabs(1);
    expect(await esiPausedFor()).not.toBeNull();
  });

  it('still sends a call a user waits on, and passes ESI\'s own answer back', async () => {
    fetchMock.mockImplementation(async () => maintenance());
    await tabs(1);
    await expect(names(true)).rejects.toBeInstanceOf(EsiServerError);
    fetchMock.mockImplementation(async () => Response.json([]));
    expect((await names(true)).status).toBe(200);
  });

  it('needs two spaced 503s to confirm an outage ESI does not name, and ignores other routes', async () => {
    fetchMock.mockImplementation(async () => maintenance());
    for (let i = 0; i < 5; i++) await names(true).catch(() => {});
    expect(await esiPausedFor()).toBeNull();

    fetchMock.mockImplementation(async () => new Response('', { status: 503 }));
    await tabs(1);
    expect(await esiPausedFor()).toBeNull();
    wait(31);
    await tabs(1);
    expect(await esiPausedFor()).not.toBeNull();
  });

  it('takes two 503s far apart as separate failures', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 503 }));
    await tabs(1);
    wait(3600);
    await tabs(1);
    expect(await esiPausedFor()).toBeNull();
  });

  it.each([
    ['a timeout', async () => { throw new DOMException('timed out', 'TimeoutError'); }],
    ['a 502', async () => new Response('', { status: 502 })],
    ['a 420', async () => new Response('', { status: 420 })],
  ])('does not pause on %s, and still asks at most four times a minute', async (_, fail) => {
    fetchMock.mockImplementation(fail);
    for (let second = 0; second < 60; second += 5) {
      await tabs(5);
      wait(5);
    }
    expect(await esiPausedFor()).toBeNull();
    expect(calls('/status')).toBeLessThanOrEqual(4);
  });

  /** Starts a check whose answer is held back, then lets the shared status slot run out so a second check can overtake it. */
  async function overtaken(answer: () => Response) {
    const asked = Promise.withResolvers<void>();
    const held = Promise.withResolvers<Response>();
    fetchMock.mockImplementationOnce(() => {
      asked.resolve();
      return held.promise;
    });
    const check = refreshServerStatusOnView();
    await asked.promise;
    wait(31);
    return async () => {
      held.resolve(answer());
      await check;
    };
  }

  it('ignores a maintenance 503 that lands after a newer success, and stays online through the next check', async () => {
    const release = await overtaken(maintenance);
    fetchMock.mockImplementation(async () => online());
    await tabs(1);
    await release();
    expect(calls('/status')).toBe(2);
    expect((await storedRow(STATUS_KEY))?.body).toMatchObject({ status: { state: 'online' } });
    expect(await esiPausedFor()).toBeNull();

    wait(120);
    await tabs(1);
    expect(calls('/status')).toBe(3);
    expect((await storedRow(STATUS_KEY))?.body).toMatchObject({ status: { state: 'online' } });
    expect(await esiPausedFor()).toBeNull();
  });

  it('keeps the pause when a success asked for earlier lands after it, until a newer success', async () => {
    const release = await overtaken(online);
    fetchMock.mockImplementation(async () => maintenance());
    await tabs(1);
    await release();
    expect(calls('/status')).toBe(2);
    expect((await storedRow(STATUS_KEY))?.body).toMatchObject({ status: { state: 'offline' } });
    expect(await esiPausedFor()).not.toBeNull();

    wait(61);
    fetchMock.mockImplementation(async () => online());
    await tabs(1);
    expect((await storedRow(STATUS_KEY))?.body).toMatchObject({ status: { state: 'online' } });
    expect(await esiPausedFor()).toBeNull();
  });

  it('asks for the whole status, so a check that outlasts a maintenance 503 stores its own answer and ends the pause', async () => {
    fetchMock.mockImplementationOnce(async () => online());
    await tabs(1);
    wait(35);

    const releaseFirst = await overtaken(maintenance);
    const releaseSecond = await overtaken(online);
    const [, init] = fetchMock.mock.lastCall as unknown as [string, RequestInit];
    expect(new Headers(init.headers).has('If-None-Match')).toBe(false);

    await releaseFirst();
    expect((await storedRow(STATUS_KEY))?.body).toMatchObject({ status: { state: 'offline' } });
    expect(await esiPausedFor()).not.toBeNull();

    await releaseSecond();
    expect(calls('/status')).toBe(3);
    expect(await storedRow(STATUS_KEY)).toMatchObject({ body: { status: { state: 'online' } }, etags: ['"online"'] });
    expect(await esiPausedFor()).toBeNull();
  });

  it('lets the pause run out when nobody checks', async () => {
    fetchMock.mockImplementation(async () => maintenance());
    await tabs(1);
    wait(5 * 60);
    fetchMock.mockImplementation(async () => Response.json([]));
    expect((await names()).status).toBe(200);
  });
});
