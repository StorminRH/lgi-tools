import { expect, it } from 'vitest';
import { describeFailure } from './failure-reason';

const named = (name: string, fields: object = {}, message = 'select "secret" from users') =>
  Object.assign(new Error(message), { name, ...fields });
const wrapped = (cause: unknown) => new Error('Failed query: select "secret"', { cause });

it.each([
  ['a timeout', new DOMException('https://secret', 'TimeoutError'), 'A request timed out', true],
  ['a wrapped timeout', wrapped(new DOMException('x', 'TimeoutError')), 'A request timed out', true],
  ['an ESI refusal', named('EsiBudgetExhaustedError'), 'ESI calls are paused or over their limit', true],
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
