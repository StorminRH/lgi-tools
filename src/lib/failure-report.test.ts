import { afterEach, expect, test, vi } from 'vitest';
import { silenceConsolePrefixes } from './__tests__/console-tags';
import { bestEffort } from './best-effort';
import { recordFailure, recordFailureDetail, reportFailure, setFailureSink } from './failure-report';

afterEach(() => {
  setFailureSink(null);
  vi.restoreAllMocks();
});

const down = (message = 'connect to secret.host') => Object.assign(new Error(message), { name: 'EsiServerError', status: 503 });
const DOWN = { service: 'ESI', errorClass: 'EsiServerError', reason: 'A service answered HTTP 503', retryable: true };

test('logs the subject and the error but stores neither', async () => {
  const errors = silenceConsolePrefixes('error', ['[esi-dispatch] ']);
  const sink = vi.fn().mockResolvedValue(undefined);
  setFailureSink(sink);
  const error = down();

  await reportFailure('esi-dispatch', 'refresh', error, { subject: 'user-1', attempts: 2 });

  expect(errors).toHaveBeenCalledExactlyOnceWith('[esi-dispatch] refresh failed for user-1', error);
  expect(sink).toHaveBeenCalledExactlyOnceWith({ scope: 'esi-dispatch', step: 'refresh', attempts: 2, ...DOWN });
});

test('stores an error once however many layers report it, and each thrown string', async () => {
  const sink = vi.fn().mockResolvedValue(undefined);
  setFailureSink(sink);
  const error = down();
  await recordFailure('inner', 'read', error);
  await recordFailure('outer', 'run', error);
  await recordFailure('outer', 'run', 'thrown');
  await recordFailure('outer', 'run', 'thrown');
  expect(sink.mock.calls.map(([report]) => report.scope)).toEqual(['inner', 'outer', 'outer']);
});

test('only logs when no sink is installed', async () => {
  const errors = silenceConsolePrefixes('error', ['[scope] ']);
  await reportFailure('scope', 'step', down());
  await recordFailureDetail({ scope: 'scope', step: 'step', attempts: null, ...DOWN });
  expect(errors).toHaveBeenCalledOnce();
});

test('bestEffort stores what it swallows', async () => {
  silenceConsolePrefixes('error', ['[ops] ']);
  const sink = vi.fn().mockResolvedValue(undefined);
  setFailureSink(sink);
  await bestEffort('ops', 'alert', 'job 7', () => Promise.reject(down()));
  expect(sink).toHaveBeenCalledExactlyOnceWith({ scope: 'ops', step: 'alert', attempts: null, ...DOWN });
});
