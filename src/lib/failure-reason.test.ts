import { expect, it, onTestFinished, vi } from 'vitest';
import { ConvexDoorError } from './convex-http-door';
import { classifyFailure, describeFailure, nameService } from './failure-reason';
import { recordFailure, setFailureSink, type FailureReport } from './failure-report';

const named = (name: string, fields: object = {}, message = 'select "secret" from users') =>
  Object.assign(new Error(message), { name, ...fields });
const wrapped = (cause: unknown) => new Error('Failed query: select "secret"', { cause });

it.each([
  ['a timeout', new DOMException('https://secret', 'TimeoutError'), 'A request timed out', true],
  ['a wrapped timeout', wrapped(new DOMException('x', 'TimeoutError')), 'A request timed out', true],
  ['an ESI refusal', named('EsiBudgetExhaustedError'), 'ESI calls are paused or over their limit', true],
  ['a refusal from Convex', Object.assign(new Error('secret'), { data: { code: 'MAP_TOO_LARGE' } }), 'Refused with MAP_TOO_LARGE', true],
  ['a changed answer', named('EsiContractError'), 'A service answered in an unexpected format', true],
  ['a server error', named('EsiServerError', { status: 503 }), 'A service answered HTTP 503', true],
  ['refused access', named('GscRequestError', { status: 403 }), 'Access refused (HTTP 403)', false],
  ['a dropped connection', wrapped(named('Error', { code: 'CONNECTION_CLOSED' })), 'Temporary database or connection failure', true],
  ['a protocol violation', wrapped(named('PostgresError', { code: '08P01' })), 'Temporary database or connection failure', true],
  ['a deadlock', named('PostgresError', { code: '40P01' }), 'Temporary database or connection failure', true],
  ['a broken statement', wrapped(named('PostgresError', { code: '42P01' })), 'Database error 42P01', false],
  ['a read-only database', named('PostgresError', { code: '25006' }), 'Database error 25006', true],
  ['a database error with no code', named('NeonDbError'), 'Database error', true],
  ['an unreachable host', new TypeError('fetch failed'), 'A service could not be reached', true],
  ['a bug', new RangeError('secret'), 'Unexpected RangeError', true],
  ['a name that is really a message', named('token=secret'), 'Unexpected Error', true],
  ['a thrown string', 'secret', 'Unexpected Error', true],
])('describes %s without quoting it', (_label, error, reason, retryable) => {
  expect(describeFailure(error)).toEqual({ reason, retryable });
});

it.each([
  ['the database', wrapped(named('PostgresError', { code: '42P01' })), 'database', '42P01'],
  ['ESI', named('EsiServerError', { status: 503 }), 'ESI', 'EsiServerError'],
  ['Google', named('GscRequestError', { status: 403 }), 'Google', 'GscRequestError'],
  ['Convex', new ConvexDoorError('secret'), 'Convex', 'ConvexDoorError'],
  ['nothing it can tell', new RangeError('secret'), null, 'RangeError'],
])('names %s as the service that failed', (_label, error, service, errorClass) => {
  expect(classifyFailure(error)).toMatchObject({ service, errorClass });
});

it.each([
  ['directly', (error: Error) => error],
  ['through a cause', (error: Error) => wrapped(error)],
])('stores no error name or service that could carry a secret, %s', async (_label, wrap) => {
  const sink = vi.fn(async (_report: FailureReport) => {});
  setFailureSink(sink);
  onTestFinished(() => setFailureSink(null));
  for (const service of ['https://api.example.com/x?token=example', 'user:token@example.com', 'token=example', 'example token.com']) {
    await recordFailure('cron:prices', 'run', wrap(named('token=example', { service })));
    expect(sink).toHaveBeenLastCalledWith({
      scope: 'cron:prices', step: 'run', attempts: null, service: null,
      errorClass: 'Error', reason: 'Unexpected Error', retryable: true,
    });
  }
  await recordFailure('cron:prices', 'run', wrap(named('TimeoutError', { service: 'esi.evetech.net' })));
  expect(sink).toHaveBeenLastCalledWith(expect.objectContaining({ service: 'esi.evetech.net', errorClass: 'TimeoutError' }));
});

it('names the host a failed request was sent to, and leaves alone what cannot be marked', () => {
  const timeout = new DOMException('x', 'TimeoutError');
  nameService(timeout, 'anoik.is');
  expect(classifyFailure(wrapped(timeout))).toMatchObject({ service: 'anoik.is', reason: 'A request timed out' });
  for (const thrown of ['text', null, Object.freeze(new Error('frozen'))]) {
    nameService(thrown, 'anoik.is');
    expect(classifyFailure(thrown).service).toBeNull();
  }
});
