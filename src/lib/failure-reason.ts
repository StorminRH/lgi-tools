import { errorChainSome, isTimeoutError } from './error-chain';
import { isNeonColdStartError } from './neon-cold-start-retry';

/** What a failure is, in words safe to store and show. */
export interface FailureReason {
  readonly reason: string;
  /** False when a repeat would meet the same answer: refused access, or a statement the database rejects. */
  readonly retryable: boolean;
}

type Described = FailureReason | null;
type ErrorNode = { readonly name?: unknown; readonly code?: unknown; readonly status?: unknown };

// PostgreSQL serialization, deadlock, lock timeout, query cancellation,
// capacity and shutdown errors, plus direct-client connection failures.
const TRANSIENT_CODES = new Set([
  '40001', '40P01', '55P03', '57014', '53300', '57P01', '57P02', '57P03',
  'CONNECT_TIMEOUT', 'CONNECTION_CLOSED', 'ECONNRESET', 'ECONNREFUSED',
  'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH',
]);
const DATABASE_ERRORS = new Set(['PostgresError', 'NeonDbError']);
/** SQLSTATE classes for bad data, broken constraints and invalid statements. */
const REJECTED_STATEMENT = /^(?:22|23|42)[A-Z0-9]{3}$/;
const SQLSTATE = /^[A-Z0-9]{5}$/;
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{1,60}$/;

function asNode(node: unknown): ErrorNode {
  return typeof node === 'object' && node !== null ? node : {};
}

export function isTransientConnection(node: unknown): boolean {
  const { code } = asNode(node);
  return typeof code === 'string' && (TRANSIENT_CODES.has(code) || /^08[A-Z0-9]{3}$/.test(code));
}

/** The first description any error in the cause chain yields. */
function firstDescribed(error: unknown, describe: (node: unknown) => Described): Described {
  let found: Described = null;
  errorChainSome(error, (node) => {
    found = describe(node);
    return found !== null;
  });
  return found;
}

function describeRefusal(node: unknown): Described {
  const { name, status } = asNode(node);
  if (name === 'EsiBudgetExhaustedError') return { reason: 'ESI calls are paused or over their limit', retryable: true };
  if (name === 'EsiContractError' || name === 'ZodError') {
    return { reason: 'A service answered in an unexpected format', retryable: true };
  }
  if (typeof status !== 'number' || status < 400 || status > 599) return null;
  const denied = status === 401 || status === 403;
  return { reason: denied ? `Access refused (HTTP ${status})` : `A service answered HTTP ${status}`, retryable: !denied };
}

function describeDatabase(node: unknown): Described {
  if (isTransientConnection(node)) return { reason: 'Temporary database or connection failure', retryable: true };
  const { name, code } = asNode(node);
  if (typeof name !== 'string' || !DATABASE_ERRORS.has(name)) return null;
  if (typeof code !== 'string' || !SQLSTATE.test(code)) return { reason: 'Database error', retryable: true };
  return { reason: `Database error ${code}`, retryable: !REJECTED_STATEMENT.test(code) };
}

function unexpectedReason(error: unknown): FailureReason {
  const name = error instanceof Error && ERROR_NAME.test(error.name) ? error.name : 'Error';
  return { reason: `Unexpected ${name}`, retryable: true };
}

/**
 * Names a failure without quoting it. Driver and vendor messages can hold
 * SQL, parameters, response bodies and connection details, so none of their
 * text is used: only the error's kind, an HTTP status or a SQLSTATE.
 */
export function describeFailure(error: unknown): FailureReason {
  if (isTimeoutError(error)) return { reason: 'A request timed out', retryable: true };
  const refused = firstDescribed(error, describeRefusal);
  if (refused) return refused;
  if (isNeonColdStartError(error)) return { reason: 'Temporary database or connection failure', retryable: true };
  const database = firstDescribed(error, describeDatabase);
  if (database) return database;
  if (error instanceof TypeError && error.message === 'fetch failed') {
    return { reason: 'A service could not be reached', retryable: true };
  }
  return unexpectedReason(error);
}
