import { after } from 'next/server';
import { bestEffort } from './best-effort';
import type { WorkDeferrer } from './deferred-work';

type Scheduled = { ok: true } | { ok: false; error: unknown };

/**
 * Hands `task` to Next's after(), which keeps the invocation alive until it
 * settles. after() throws instead when there is no request scope to extend.
 */
function scheduleAfter(task: Promise<unknown> | (() => Promise<unknown>)): Scheduled {
  try {
    after(task);
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Runs best-effort work after the response. A rejection is logged as
 * `[scope] label write failed`. When after() throws, the work is dropped,
 * never run inline, and `[scope] label scheduling failed` is logged.
 */
export function runAfterResponse(scope: string, label: string, task: () => Promise<unknown>): void {
  const scheduled = scheduleAfter(() => bestEffort(scope, `${label} write`, null, task));
  if (!scheduled.ok) console.error(`[${scope}] ${label} scheduling failed`, scheduled.error);
}

/**
 * The deferrer Next installs behind deferWork. It declines when after()
 * throws, so deferWork runs the task inline: that bookkeeping (ESI budget
 * reports, resolved names) is shared with Convex and scripts and is never
 * dropped, unlike runAfterResponse's writes.
 */
export const deferAfterResponse: WorkDeferrer = (task) => scheduleAfter(task).ok;

/**
 * Keeps the invocation alive until work that has already started settles.
 * Next holds a promise on its own, apart from the queued callbacks, so slow
 * work does not delay the cache expiries those callbacks ask for. Outside a
 * request there is nothing to keep alive, and the work goes on as it was.
 */
export function holdInvocationFor(work: Promise<unknown>): void {
  scheduleAfter(work);
}
