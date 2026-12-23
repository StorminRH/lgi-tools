import { DrizzleQueryError } from 'drizzle-orm/errors';
import { expect, it } from 'vitest';
import { ExpiredSdeRelease } from './http-download';
import { SdeContractError } from './sde-contract-error';
import { parseSdeManifest, SdeUnavailable } from './http-manifest';
import { classifySdeFailure, InvalidSdeCandidate, SdeSuperseded } from './sde-failure';

const sensitive = 'sensitive SQL, parameters, URL or payload';
const dbFailure = (cause: Error) => new DrizzleQueryError('select $1', [sensitive], cause);

it.each([
  '08006', '40001', '40P01', '55P03', '57014', '53300', '57P01', '57P02', '57P03',
  'CONNECT_TIMEOUT', 'CONNECTION_CLOSED', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT',
])('allows a later check after a database or connection failure (%s)', code => {
  const failure = dbFailure(Object.assign(new Error(sensitive), { code }));
  expect(classifySdeFailure(failure)).toEqual({
    retryable: true, reason: 'Temporary database or connection failure',
  });
});

it.each([
  new SdeUnavailable(sensitive),
  new ExpiredSdeRelease(sensitive),
  new DOMException(sensitive, 'AbortError'),
  Object.assign(new Error(sensitive), { code: 'ERR_STREAM_PREMATURE_CLOSE' }),
  Object.assign(new Error(sensitive), { name: 'NeonDbError', message: 'Server error (HTTP status 503)' }),
])('retries wrapped upstream interruptions without recording their details', cause => {
  const result = classifySdeFailure(new Error(sensitive, { cause }));
  expect(result.retryable).toBe(true);
  expect(result.reason).not.toContain(sensitive);
});

it('recognizes a timeout inside a wrapped Neon source error', () => {
  const failure = dbFailure(Object.assign(new Error(sensitive), {
    sourceError: new DOMException(sensitive, 'TimeoutError'),
  }));
  expect(classifySdeFailure(failure)).toEqual({ retryable: true, reason: 'SDE operation timed out' });
});

it('retries a truncated manifest even if no network error was raised', () => {
  let failure: unknown;
  try {
    JSON.parse('{"tables":');
  } catch (error) {
    failure = error;
  }
  expect(classifySdeFailure(failure).retryable).toBe(true);
});

it.each([
  dbFailure(Object.assign(new Error(sensitive), { code: '42P01' })),
  dbFailure(Object.assign(new Error(sensitive), { code: '23505' })),
  new Error('Invalid SDE candidate: ' + sensitive),
  new SyntaxError('Invalid JavaScript: ' + sensitive),
  new TypeError(sensitive),
  sensitive,
  null,
])('retries unknown failures without persisting their details', error => {
  expect(classifySdeFailure(error)).toEqual({
    retryable: true, reason: 'Unexpected SDE failure',
  });
});

it('preserves safe validation diagnostics and excludes nested driver details', () => {
  const check = 'manufacturing calculation for blueprint 300 (seed replay)';
  const failure = new InvalidSdeCandidate(check, { cause: new Error(sensitive) });
  expect(classifySdeFailure(failure)).toEqual({ retryable: false, reason: 'Invalid SDE candidate: ' + check });
});

it('blocks only typed contract errors and keeps remote fields out of the reason', () => {
  expect(() => parseSdeManifest({ release: sensitive })).toThrow(SdeContractError);
  expect(classifySdeFailure(new Error(sensitive, { cause: new SdeContractError(sensitive) }))).toEqual({
    retryable: false, reason: 'CCP SDE manifest or row failed schema validation',
  });
});

it('names an import another writer overtook and leaves it for the next window', () => {
  expect(classifySdeFailure(new SdeSuperseded())).toEqual({
    retryable: true, reason: 'Another update changed the installed SDE during the import',
  });
});
