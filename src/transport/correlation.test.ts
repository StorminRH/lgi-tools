import { expect, onTestFinished, test, vi } from 'vitest';
import { conflictFailure, forbiddenFailure } from '@/lib/failure';
import { problemBodySchema } from '@/lib/problem';
import { addDependencyTiming } from '@/lib/dependency-timing';
import { problemResponse } from './api-response';
import {
  currentCorrelationId,
  currentDependencyTimings,
  currentDependencyWallMs,
  currentStashedFailure,
  stashFailure,
  withCorrelationScope,
} from './correlation';

/** Pins the clock each recorded call reads as its end. */
function clockAt(...ends: number[]): void {
  const spy = vi.spyOn(performance, 'now');
  onTestFinished(() => {
    spy.mockRestore();
  });
  for (const end of ends) spy.mockReturnValueOnce(end);
}

test('concurrent correlation scopes keep independent ids, timings, and failure stashes', async () => {
  clockAt(1_000, 1_000);
  const observe = (kind: 'neon' | 'esi', ms: number) =>
    withCorrelationScope(async () => {
      const id = currentCorrelationId();
      addDependencyTiming(kind, ms);
      await Promise.resolve();
      stashFailure(kind === 'neon' ? conflictFailure('template_limit') : forbiddenFailure());
      await Promise.resolve();
      return {
        id,
        idAfterAwait: currentCorrelationId(),
        dependencies: { ...currentDependencyTimings() },
        failure: currentStashedFailure(),
      };
    });

  const [first, second] = await Promise.all([observe('neon', 12), observe('esi', 30)]);

  expect(first.id).not.toBe(second.id);
  expect(first.idAfterAwait).toBe(first.id);
  expect(second.idAfterAwait).toBe(second.id);
  expect(first.dependencies).toEqual({ neon: { ms: 12, calls: 1, wallMs: 12 } });
  expect(second.dependencies).toEqual({ esi: { ms: 30, calls: 1, wallMs: 30 } });
  expect(first.failure).toEqual({ category: 'conflict', code: 'template_limit' });
  expect(second.failure).toEqual({ category: 'forbidden', code: 'forbidden' });
});

test('a scope accumulates repeated calls per dependency kind into snapshots that later calls do not change', async () => {
  clockAt(100, 200, 300);
  const { empty, snapshot, later } = await withCorrelationScope(async () => {
    const wallBefore = currentDependencyWallMs();
    addDependencyTiming('neon', 5);
    const taken = currentDependencyTimings();
    addDependencyTiming('neon', 7);
    addDependencyTiming('redis', 2);
    return { empty: wallBefore, snapshot: taken, later: { ...currentDependencyTimings() } };
  });

  expect(empty).toBe(0);
  expect(snapshot).toEqual({ neon: { ms: 5, calls: 1, wallMs: 5 } });
  expect(later).toEqual({
    neon: { ms: 12, calls: 2, wallMs: 12 },
    redis: { ms: 2, calls: 1, wallMs: 2 },
  });
});

test('overlapping calls count once in wall time but in full in summed time', async () => {
  // ESI calls ending at 100 and 150 cover 0-150; the Redis call ending at
  // 160 covers 60-160, so together the run waited 0-160, not 250 ms.
  clockAt(100, 150, 160);
  const { timings, wallMs } = await withCorrelationScope(async () => {
    addDependencyTiming('esi', 100);
    addDependencyTiming('esi', 100);
    addDependencyTiming('redis', 100);
    return { timings: currentDependencyTimings(), wallMs: currentDependencyWallMs() };
  });

  expect(timings.esi).toEqual({ ms: 200, calls: 2, wallMs: 150 });
  expect(timings.redis).toEqual({ ms: 100, calls: 1, wallMs: 100 });
  expect(wallMs).toBe(160);
});

test('a scope counts calls answered with a 4xx status, leaving rate limiting to its own outcome', async () => {
  clockAt(10, 20, 30, 40, 50, 60, 70);
  const timings = await withCorrelationScope(async () => {
    addDependencyTiming('esi', 1, { status: 200 });
    addDependencyTiming('esi', 1, { status: 404 });
    addDependencyTiming('esi', 1, { status: 400 });
    addDependencyTiming('esi', 1, { status: 420 });
    addDependencyTiming('esi', 1, { status: 429 });
    addDependencyTiming('esi', 1, { status: 503 });
    addDependencyTiming('esi', 1);
    return currentDependencyTimings();
  });

  expect(timings.esi).toEqual({ ms: 7, calls: 7, wallMs: 7, status4xx: 2 });
});

test('outside any scope each id is fresh, a recorded timing is swallowed, and nothing is timed or stashed', () => {
  expect(currentCorrelationId()).not.toBe(currentCorrelationId());
  expect(() => addDependencyTiming('esi', 40)).not.toThrow();
  expect(currentDependencyTimings()).toEqual({});
  expect(currentDependencyWallMs()).toBe(0);
  expect(currentStashedFailure()).toBeNull();
});

test('problem responses built in one scope share its correlation id and stash a code the status alone cannot express', async () => {
  const { first, second, recorded, stashed } = await withCorrelationScope(async () => {
    const a = problemBodySchema.parse(await problemResponse(forbiddenFailure()).json());
    const b = problemBodySchema.parse(await problemResponse(conflictFailure('template_limit')).json());
    return {
      first: a,
      second: b,
      recorded: currentCorrelationId(),
      stashed: currentStashedFailure(),
    };
  });

  expect(first.correlationId).toBe(second.correlationId);
  expect(first.correlationId).toBe(recorded);
  expect(second.status).toBe(409);
  expect(stashed).toEqual({ category: 'conflict', code: 'template_limit' });
});
