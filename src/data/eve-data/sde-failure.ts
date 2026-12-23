import { errorChainSome, isTimeoutError } from '@/lib/error-chain';
import { isNeonColdStartError } from '@/lib/neon-cold-start-retry';
import { SdeContractError } from './sde-contract-error';
import { asRecord } from './coerce';
import { ExpiredSdeRelease, IncompleteSdeTransfer } from './http-download';
import { SdeUnavailable } from './http-manifest';

// PostgreSQL serialization, deadlock, lock timeout, query cancellation,
// capacity and shutdown errors, plus direct-client connection failures.
const transientCodes = new Set([
  '40001', '40P01', '55P03', '57014', '53300', '57P01', '57P02', '57P03',
  'CONNECT_TIMEOUT', 'CONNECTION_CLOSED', 'ECONNRESET', 'ECONNREFUSED',
  'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH',
]);

function transientConnection(node: unknown) {
  const code = asRecord(node)?.code;
  return typeof code === 'string' && (transientCodes.has(code) || /^08[A-Z0-9]{3}$/.test(code));
}

function incompleteTransfer(node: unknown) {
  // A prematurely closed JSONL row or manifest can reach JSON.parse without
  // the HTTP client observing a socket failure. Contract violations throw
  // separate validation errors and are never retried as parse interruptions.
  return node instanceof IncompleteSdeTransfer
    || (node instanceof SyntaxError && node.message.includes('JSON'))
    || asRecord(node)?.name === 'AbortError'
    || asRecord(node)?.code === 'ERR_STREAM_PREMATURE_CLOSE';
}

// Only pass application-defined check names, blueprint IDs and draw seeds.
export class InvalidSdeCandidate extends Error {
  constructor(check: string, options?: ErrorOptions) {
    super('Invalid SDE candidate: ' + check, options);
  }
}

/** Another writer changed the installation after this one read it. */
export class SdeSuperseded extends Error {
  constructor() { super('The SDE installation changed before this write'); }
}

/** The write gave up waiting for another one, so it says nothing about the data. */
export function isLockTimeout(error: unknown): boolean {
  return errorChainSome(error, node => asRecord(node)?.code === '55P03');
}

/** Only safe summaries reach persisted state. Driver messages can include SQL,
 * parameters and connection details, even when nested below a generic error. */
export function classifySdeFailure(error: unknown): { retryable: boolean; reason: string } {
  let permanent: string | undefined;
  errorChainSome(error, node => {
    if (node instanceof InvalidSdeCandidate) permanent = node.message;
    if (node instanceof SdeContractError) permanent = 'CCP SDE manifest or row failed schema validation';
    return permanent !== undefined;
  });
  if (permanent) return { retryable: false, reason: permanent };
  if (isTimeoutError(error)) return { retryable: true, reason: 'SDE operation timed out' };
  if (errorChainSome(error, node => node instanceof SdeUnavailable)) {
    return { retryable: true, reason: 'CCP SDE manifest unavailable' };
  }
  if (errorChainSome(error, node => node instanceof ExpiredSdeRelease)) {
    return { retryable: true, reason: 'CCP SDE release expired during download' };
  }
  if (errorChainSome(error, node => node instanceof SdeSuperseded)) {
    return { retryable: true, reason: 'Another update changed the installed SDE first' };
  }
  if (errorChainSome(error, incompleteTransfer)) {
    return { retryable: true, reason: 'SDE transfer was interrupted or incomplete' };
  }
  if (isNeonColdStartError(error) || errorChainSome(error, transientConnection)) {
    return { retryable: true, reason: 'Temporary database or connection failure' };
  }
  return { retryable: true, reason: 'Unexpected SDE failure' };
}
