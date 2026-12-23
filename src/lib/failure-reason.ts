import { readConvexError } from './convex-error';
import { errorChainSome, isNeonColdStartError, isTimeoutError } from './error-chain';

/** What a failure is, in words safe to store and show. */
export interface FailureReason {
  readonly reason: string;
  /** False when a repeat would meet the same answer: refused access, or a statement the database rejects. */
  readonly retryable: boolean;
}

/** A failure's reason, with what the dashboard groups it by. */
export interface FailureDetail extends FailureReason {
  /** The outside service that failed: a host name, or the database, ESI, Google or Convex. Null when the error does not say. */
  readonly service: string | null;
  /** A database or system error code, or the error's name. */
  readonly errorClass: string;
}

type Described = FailureReason | null;
type ErrorNode = {
  readonly name?: unknown;
  readonly code?: unknown;
  readonly status?: unknown;
  readonly service?: unknown;
};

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
const ERROR_CODE = /^[A-Z0-9_]{2,40}$/;
const SQLSTATE = /^[A-Z0-9]{5}$/;
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{1,60}$/;
/** A name this app gives a service, or a host name. Never a URL, which can carry a token. */
export const SERVICE_NAME = /^(?:database|ESI|Google|Convex|localhost|(?=.{1,100}$)(?:[a-z0-9-]{1,63}\.)+[a-z][a-z0-9-]{1,62})$/;
/** An error code or an error's name. */
export const ERROR_CLASS = /^(?:[A-Z0-9_]{2,40}|[A-Za-z][A-Za-z0-9]{1,60})$/;

/** The service refused who is asking, so asking again gets the same answer. */
export function isAccessRefused(status: number): boolean {
  return status === 401 || status === 403;
}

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
  const refusal = readConvexError(node)?.code;
  if (refusal !== undefined && ERROR_CODE.test(refusal)) return { reason: `Refused with ${refusal}`, retryable: true };
  const { name, status } = asNode(node);
  if (name === 'EsiBudgetExhaustedError') return { reason: 'ESI calls are paused or over their limit', retryable: true };
  if (name === 'EsiContractError' || name === 'ZodError') {
    return { reason: 'A service answered in an unexpected format', retryable: true };
  }
  if (typeof status !== 'number' || status < 400 || status > 599) return null;
  const denied = isAccessRefused(status);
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

const MAX_CAUSE_DEPTH = 5;

/**
 * A short, message-free label for an unexpected error, so the admin dashboard
 * can name a cause without storing text that may carry user data: the first
 * error code in the cause chain (a Postgres SQLSTATE such as 23502, or a system
 * code such as ECONNRESET), else the innermost inspected error's name. A name
 * that does not look like one may be a message, so it becomes `Error`.
 */
export function errorClassOf(error: unknown): string {
  let current = error;
  let name = error instanceof Error ? error.name : typeof error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && ERROR_CODE.test(code)) return code;
    name = current.name;
    current = current.cause;
  }
  return ERROR_NAME.test(name) ? name : 'Error';
}

const SERVICES: readonly (readonly [RegExp, string])[] = [
  [/^(?:PostgresError|NeonDbError)$/, 'database'],
  [/^Esi/, 'ESI'],
  [/^Gsc/, 'Google'],
];

function serviceNamedBy(node: unknown): string | null {
  const { name, service } = asNode(node);
  if (typeof service === 'string' && SERVICE_NAME.test(service)) return service;
  if (typeof name !== 'string') return null;
  return SERVICES.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}

/** The service named by the first error in the chain that names one. */
function serviceOf(error: unknown): string | null {
  let service: string | null = null;
  errorChainSome(error, (node) => {
    service = serviceNamedBy(node);
    return service !== null;
  });
  return service;
}

/** Notes on a failed request which host it was sent to, for `classifyFailure` to read. */
export function nameService(error: unknown, service: string): void {
  if (typeof error !== 'object' || error === null || !Object.isExtensible(error)) return;
  Object.defineProperty(error, 'service', { value: service, configurable: true });
}

export function classifyFailure(error: unknown): FailureDetail {
  return { ...describeFailure(error), service: serviceOf(error), errorClass: errorClassOf(error) };
}

/** The failure that decides what happens to a run with several: one a repeat can fix, or else the first. */
export function leadFailure(failures: readonly FailureReason[]): FailureReason | undefined {
  return failures.find((failure) => failure.retryable) ?? failures[0];
}
