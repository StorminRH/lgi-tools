import {
  fetchStored,
  inDowntimeWindow,
  isDue,
  noteStatusOutcome,
  recordMetas,
  serverErrorMeta,
  storedRow,
  STATUS_KEY,
  type EsiResponseMeta,
  type StoredRow,
} from '@/data/esi-store';
import { PAUSED_RECHECK_MAX_MS } from '@/lib/live-dataset';
import { EsiServerError } from '@/platform/esi';
import { claimStatusCheck, esiPausedFor, setEsiPause } from '@/platform/esi/maintenance';
import { parseServerStatus } from './parse';
import { statusRecordOf, type StatusRecord } from './record';
import type { ServerStatus } from './types';

/** ESI's answers while Tranquility is down; nothing else counts toward the downtime halt. */
const DOWN_STATUSES = new Set([503, 504]);
const OFFLINE: ServerStatus = { state: 'offline' };
const MAINTENANCE = /\bmaintenance mode\b/i;

/** One status check at a time across every instance. Longer than CONFIRM_MIN_MS, so any second check in a row can confirm an outage. */
const CHECK_SECONDS = 30;
/** The cooldown between recovery checks while ESI is paused. */
const PAUSED_CHECK_SECONDS = 60;
/** How long a pause outlasts the last check that found ESI down, so it survives a quiet minute and never sticks. Longer only when ESI's own expiry puts the next check later. */
const PAUSE_SECONDS = 5 * 60;
/** How long a pause outlasts the moment its next check falls due: one open page's longest wait, and time for that request to arrive. */
const CHECK_MARGIN_SECONDS = PAUSED_RECHECK_MAX_MS / 1000 + 30;
/** Two bare 503s or 504s this far apart confirm an outage. Further apart they are two separate failures. */
const CONFIRM_MIN_MS = 25_000;
const CONFIRM_MAX_MS = PAUSE_SECONDS * 1000;

type Settled =
  | { readonly kind: 'answered'; readonly status: ServerStatus; readonly meta: EsiResponseMeta }
  | { readonly kind: 'down'; readonly meta: EsiResponseMeta; readonly maintenance: boolean }
  | { readonly kind: 'failed' };
type Answer = Settled | { readonly kind: 'unchanged' };

/**
 * One whole status read through the store, never a 304, with no retries: a
 * 503 or 504 is an answer (Tranquility is down) and a 4xx, timeout, budget
 * refusal or malformed body says nothing about the server. `unchanged` means that ESI
 * was not asked. Either answer carries `checkedAt`, so the stored row and
 * the shared pause put overlapping checks in the same order.
 */
async function askEsi(checkedAt: number): Promise<Answer> {
  try {
    const result = await fetchStored(STATUS_KEY, { parse: parseServerStatus });
    if (result.kind === 'unchanged') return { kind: 'unchanged' };
    if (result.kind === 'error') return { kind: 'failed' };
    return { kind: 'answered', status: result.value, meta: { ...result.meta, checkedAt } };
  } catch (error) {
    if (error instanceof EsiServerError && DOWN_STATUSES.has(error.status)) {
      return { kind: 'down', meta: serverErrorMeta(STATUS_KEY, error, checkedAt), maintenance: MAINTENANCE.test(error.body ?? '') };
    }
    return { kind: 'failed' };
  }
}

/** The row to write for an answer: the new document with the halt moved on, under the answer's expiry. */
function answeredRecord(answer: Exclude<Settled, { kind: 'failed' }>, held: StatusRecord, checkedAt: number): EsiResponseMeta {
  const status = answer.kind === 'answered' ? answer.status : OFFLINE;
  const record: StatusRecord = { status, halt: noteStatusOutcome(held.halt, answer.kind, checkedAt) };
  return { ...answer.meta, body: record };
}

/** The last status answer was already down, recently but not in the same burst. */
function downBefore(row: StoredRow | null, held: StatusRecord, checkedAt: number): boolean {
  if (row === null || held.status.state !== 'offline') return false;
  const since = checkedAt - row.checkedAt;
  return since >= CONFIRM_MIN_MS && since <= CONFIRM_MAX_MS;
}

/**
 * The pause a down answer calls for, once the outage is confirmed: ESI said
 * it is in maintenance, or answered 503 or 504 twice. The next check is due a
 * minute on, or at ESI's own expiry when that is later, and the pause lasts
 * until an open page has had time to make it. The daily window has its own rule and its own end: the halt.
 */
function pauseFor(answer: Settled, confirmed: boolean, checkedAt: number): { expiresAt: number; seconds: number } | null {
  if (answer.kind !== 'down' || inDowntimeWindow(checkedAt)) return null;
  if (!answer.maintenance && !confirmed) return null;
  const expiresAt = Math.max(answer.meta.expiresAt ?? 0, checkedAt + PAUSED_CHECK_SECONDS * 1000);
  const untilNextCheck = Math.ceil((expiresAt - checkedAt) / 1000);
  return { expiresAt, seconds: Math.max(PAUSE_SECONDS, untilNextCheck + CHECK_MARGIN_SECONDS) };
}

/**
 * Records an answer, then sets or ends the pause. In that order, so a check
 * whose row was not stored leaves the pause alone too. An answer that a later
 * check has overtaken changes neither. Every success ends the pause, even one this check did not
 * see, so that a slower check's older pause cannot start after it.
 */
async function settle(answer: Exclude<Settled, { kind: 'failed' }>, held: StatusRecord, confirmed: boolean, checkedAt: number): Promise<void> {
  const pause = pauseFor(answer, confirmed, checkedAt);
  const record = answeredRecord(answer, held, checkedAt);
  if (!(await recordMetas([pause === null ? record : { ...record, expiresAt: pause.expiresAt }]))) return;
  if (pause !== null) await setEsiPause(pause.seconds, checkedAt);
  else if (answer.kind === 'answered') await setEsiPause(null, checkedAt);
}

/**
 * Refreshes the stored server status once it is due. Overlapping views share
 * one check, and a paused ESI gets one a minute. A 200 stores the
 * status, a 503 stores Tranquility offline until ESI's own expiry, and
 * either moves the downtime halt on. Any other failure records nothing,
 * so the next view asks again; it only clears a failure streak it breaks.
 *
 * It records the row without clearing the reader's tag. The cached status
 * is one row whose body and expiry come from the same read, it lives until
 * that expiry, and this refresh runs only once it has passed, so there is
 * no entry left to clear. Its one trigger is the header's render, where
 * revalidateTag is unsupported.
 */
export async function refreshServerStatusOnView(): Promise<void> {
  // Only a check that will reach ESI may take the shared slot, or it would hold recovery back a whole cooldown.
  if (!(await isDue([STATUS_KEY]))) return;
  const paused = (await esiPausedFor()) !== null;
  if (!(await claimStatusCheck(paused ? PAUSED_CHECK_SECONDS : CHECK_SECONDS))) return;
  const checkedAt = Date.now();
  const answer = await askEsi(checkedAt);
  if (answer.kind === 'unchanged') return;
  const row = await storedRow(STATUS_KEY);
  const held = statusRecordOf(row?.body);
  if (answer.kind !== 'failed') return settle(answer, held, paused || downBefore(row, held, checkedAt), checkedAt);
  if (row === null || held.halt.failures.length === 0) return;
  const record: StatusRecord = { status: held.status, halt: noteStatusOutcome(held.halt, 'failed', checkedAt) };
  await recordMetas([{ key: STATUS_KEY, ...row, body: record }]);
}
