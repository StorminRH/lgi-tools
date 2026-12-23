import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isNeonColdStartError } from './error-chain';
import {
  configureNeonColdStartMetricSink,
  withColdStartRetry,
} from './neon-cold-start-retry';
import { sleep } from './retry';

type ErrorExtras = { code?: string; cause?: unknown; sourceError?: unknown };

function neonError(message: string, extras: ErrorExtras = {}): Error {
  const err = new Error(message);
  err.name = 'NeonDbError';
  return Object.assign(err, extras);
}

function drizzleWrapped(cause: Error): Error {
  return Object.assign(new Error('Failed query: select 1\nparams: '), { cause });
}

const COLD_START = 'Error connecting to database: TypeError: fetch failed';

describe('isNeonColdStartError', () => {
  it.each([
    ['connection message', neonError(COLD_START)],
    ['proxy 5xx message', neonError('Server error (HTTP status 530): <html>')],
    ['pooled Neon shutdown', drizzleWrapped(neonError('server shutting down', { code: '08P01' }))],
    ['postgres.js disconnect', drizzleWrapped(Object.assign(new Error('write failed'), { code: 'CONNECTION_CLOSED' }))],
    ['socket reset', drizzleWrapped(Object.assign(new Error('read failed'), { code: 'ECONNRESET' }))],
    ['broken pipe', drizzleWrapped(Object.assign(new Error('write failed'), { code: 'EPIPE' }))],
    ['postgres.js shutdown', drizzleWrapped(Object.assign(new Error('shutdown'), { name: 'PostgresError', code: '57P01' }))],
    ['SQLSTATE 08006', neonError('Connection terminated', { code: '08006' })],
    ['SQLSTATE 57P03', neonError('the database system is starting up', { code: '57P03' })],
    ['drizzle-wrapped via cause', drizzleWrapped(neonError(COLD_START))],
    ['nested via sourceError', neonError('outer', { sourceError: neonError(COLD_START) })],
  ])('matches %s', (_label, err) => {
    expect(isNeonColdStartError(err)).toBe(true);
  });

  it.each([
    ['proxy 4xx message', neonError('Server error (HTTP status 400): bad request')],
    ['SQL error code', neonError('relation "x" does not exist', { code: '42P01' })],
    ['unique violation', neonError('duplicate key', { code: '23505' })],
    ['bare fetch TypeError', new TypeError('fetch failed')],
    ['non-Neon protocol violation', Object.assign(new Error('protocol violation'), { code: '08P01' })],
    ['postgres.js syntax error', drizzleWrapped(Object.assign(new Error('bad SQL'), { name: 'PostgresError', code: '42601' }))],
    ['plain error', new Error(COLD_START)],
    ['non-error', 'fetch failed'],
  ])('rejects %s', (_label, err) => {
    expect(isNeonColdStartError(err)).toBe(false);
  });

  it('survives a cyclic cause chain', () => {
    const a = new Error('a');
    const b = Object.assign(new Error('b'), { cause: a });
    Object.assign(a, { cause: b });
    expect(isNeonColdStartError(a)).toBe(false);
  });

  describe('timeout-abort carve-out', () => {
    const abort = (): Error =>
      new DOMException('signal timed out', 'TimeoutError') as unknown as Error;

    it('declines a wrap caused by our own timeout abort', () => {
      const wrapped = neonError(`Error connecting to database: ${abort()}`, {
        sourceError: abort(),
      });
      expect(isNeonColdStartError(wrapped)).toBe(false);
      expect(isNeonColdStartError(drizzleWrapped(wrapped))).toBe(false);
    });

    it('still matches a genuine fetch-failure wrap', () => {
      const wrapped = neonError(COLD_START, {
        sourceError: new TypeError('fetch failed'),
      });
      expect(isNeonColdStartError(wrapped)).toBe(true);
      expect(isNeonColdStartError(drizzleWrapped(wrapped))).toBe(true);
    });
  });
});

describe('withColdStartRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    configureNeonColdStartMetricSink(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('passes a first-attempt success through untouched', async () => {
    const read = vi.fn().mockResolvedValue('rows');
    await expect(withColdStartRetry(read)).resolves.toBe('rows');
    expect(read).toHaveBeenCalledTimes(1);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('fails a timed-out query on the first attempt without multiplying the bound', async () => {
    const read = vi.fn().mockRejectedValue(
      neonError('Error connecting to database: TimeoutError: signal timed out', {
        sourceError: new DOMException('signal timed out', 'TimeoutError'),
      }),
    );
    await expect(withColdStartRetry(read)).rejects.toThrow(
      'Error connecting to database',
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('retries a transient failure and succeeds', async () => {
    const sink = vi.fn();
    configureNeonColdStartMetricSink(sink);
    const read = vi
      .fn()
      .mockRejectedValueOnce(drizzleWrapped(neonError(COLD_START)))
      .mockResolvedValue('rows');
    const result = withColdStartRetry(read);
    await vi.advanceTimersByTimeAsync(500);
    await expect(result).resolves.toBe('rows');
    expect(read).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringMatching(/^\[neon-cold-start-retry\] attempt 1\/4 failed .*; retrying in 500ms$/),
    );
    expect(sink).toHaveBeenCalledWith({ outcome: 'recovered', attempts: 2, totalDelayMs: 500 });
  });

  it('retries a timed-out connect under its own label when asked to', async () => {
    const sink = vi.fn();
    configureNeonColdStartMetricSink(sink);
    const timedOut = neonError('Error connecting to database: TimeoutError: signal timed out', {
      sourceError: new DOMException('signal timed out', 'TimeoutError'),
    });
    const read = vi.fn().mockRejectedValueOnce(drizzleWrapped(timedOut)).mockResolvedValue('rows');
    const result = withColdStartRetry(read, { label: 'warm-neon', retryTimeouts: true });

    await vi.advanceTimersByTimeAsync(499);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe('rows');
    expect(read).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalledOnce();
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/^\[warm-neon\] attempt 1\/4 failed/));
    expect(sink).toHaveBeenCalledWith({ outcome: 'recovered', attempts: 2, totalDelayMs: 500 });
  });

  it('keeps a recovered read alive until its metric sink settles', async () => {
    let finishMetric: (() => void) | undefined;
    const sink = vi.fn(
      () => new Promise<void>((resolve) => {
        finishMetric = resolve;
      }),
    );
    configureNeonColdStartMetricSink(sink);
    const read = vi.fn().mockRejectedValueOnce(neonError(COLD_START)).mockResolvedValue('rows');
    const result = withColdStartRetry(read);

    await vi.advanceTimersByTimeAsync(500);
    let settled = false;
    void result.finally(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(sink).toHaveBeenCalledOnce();
    expect(settled).toBe(false);

    finishMetric?.();
    await expect(result).resolves.toBe('rows');
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['a recovered read', 1, 500, { status: 'fulfilled', value: 'rows' }],
    ['a read that gave up', 4, 3_500, { status: 'rejected', reason: expect.objectContaining({ message: COLD_START }) }],
  ])('answers %s within a second of a metric write that never finishes', async (_label, failures, backoff, outcome) => {
    const sink = vi.fn(() => new Promise<void>(() => {}));
    configureNeonColdStartMetricSink(sink);
    const read = vi.fn().mockResolvedValue('rows');
    for (let i = 0; i < failures; i++) read.mockRejectedValueOnce(neonError(COLD_START));
    const settled = vi.fn();
    const result = Promise.allSettled([withColdStartRetry(read)]).then(settled);

    await vi.advanceTimersByTimeAsync(backoff + 999);
    expect(sink).toHaveBeenCalledOnce();
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(settled).toHaveBeenCalledExactlyOnceWith([outcome]);
  });

  it('only logs a metric write that fails after the read has answered', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    configureNeonColdStartMetricSink(() => sleep(30_000).then(() => { throw new Error('telemetry down'); }));
    const read = vi.fn().mockRejectedValueOnce(neonError(COLD_START)).mockResolvedValue('rows');
    const result = withColdStartRetry(read);
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(result).resolves.toBe('rows');
    expect(logged).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(logged).toHaveBeenCalledOnce();
  });

  it('rethrows a non-transient error immediately with one attempt', async () => {
    const sqlError = neonError('relation "x" does not exist', { code: '42P01' });
    const read = vi.fn().mockRejectedValue(sqlError);
    await expect(withColdStartRetry(read)).rejects.toBe(sqlError);
    expect(read).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('exhausts 4 attempts on the designed backoff and rethrows the last error', async () => {
    const sink = vi.fn();
    configureNeonColdStartMetricSink(sink);
    const errors = [1, 2, 3, 4].map((n) => neonError(`${COLD_START} #${n}`));
    let call = 0;
    const read = vi.fn(() => Promise.reject(errors[call++]));
    const result = withColdStartRetry(read);
    const rejection = expect(result).rejects.toBe(errors[3]);

    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(999);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1999);
    expect(read).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(4);

    await rejection;
    expect(console.warn).toHaveBeenCalledTimes(3);
    expect(sink).toHaveBeenCalledWith({ outcome: 'exhausted', attempts: 4, totalDelayMs: 3500 });
  });

  it('isolates a failing telemetry sink from a recovered read', async () => {
    configureNeonColdStartMetricSink(() => {
      throw new Error('telemetry down');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const read = vi.fn().mockRejectedValueOnce(neonError(COLD_START)).mockResolvedValue('rows');
    const result = withColdStartRetry(read);
    await vi.advanceTimersByTimeAsync(500);
    await expect(result).resolves.toBe('rows');
    expect(console.error).toHaveBeenCalledOnce();
  });
});
