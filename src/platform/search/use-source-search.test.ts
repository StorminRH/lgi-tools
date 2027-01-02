import { expect, test, vi } from 'vitest';

// platform/search may not import lib, so the hooks run on a small local stand-in
// for React instead of lib's hook runtime. State and refs keep their slots by
// call order across renders, and an effect runs again, after its last cleanup,
// only when one of its deps changes. `unmount` cleans up and drops every slot.
const rt = vi.hoisted(() => {
  type Effect = { deps: readonly unknown[]; cleanup: void | (() => void) };
  const empty = () => ({ states: [] as unknown[], refs: [] as { current: unknown }[], effects: [] as Effect[] });
  const at = { slots: empty(), state: 0, ref: 0, effect: 0 };
  return {
    react: {
      useState(initial: unknown) {
        const { states } = at.slots;
        const index = at.state++;
        if (!(index in states)) states[index] = initial;
        return [states[index], (next: unknown) => void (states[index] = next)];
      },
      useRef: (initial: unknown) => (at.slots.refs[at.ref++] ??= { current: initial }),
      useEffectEvent: (callback: unknown) => callback,
      useEffect(effect: () => void | (() => void), deps: readonly unknown[]) {
        const index = at.effect++;
        const held = at.slots.effects[index];
        if (held && deps.every((dep, i) => Object.is(dep, held.deps[i]))) return;
        held?.cleanup?.();
        at.slots.effects[index] = { deps, cleanup: effect() };
      },
    },
    render<A extends unknown[], R>(hook: (...args: A) => R, ...args: A): R {
      at.state = at.ref = at.effect = 0;
      return hook(...args);
    },
    unmount() {
      for (const effect of at.slots.effects) effect.cleanup?.();
      at.slots = empty();
    },
  };
});

vi.mock('react', () => rt.react);

import { useSearchAnswer, useSourceSearch } from './use-source-search';

/** A search whose every run waits for the test to settle it. */
function heldSearch() {
  const runs: {
    signal: AbortSignal;
    publish: (partial: string[]) => void;
    settle: PromiseWithResolvers<string[]>;
  }[] = [];
  const search = vi.fn((_query: string, signal: AbortSignal, publish: (partial: string[]) => void) => {
    const settle = Promise.withResolvers<string[]>();
    runs.push({ signal, publish, settle });
    return settle.promise;
  });
  return { search, runs };
}

test('answers the query that held for the debounce, tagged with it, and only the latest run lands', async () => {
  vi.useFakeTimers();
  rt.unmount();
  const { search, runs } = heldSearch();
  const answer = (query: string) => rt.render(useSearchAnswer<string[]>, query, search, 100);

  expect(answer('ve')).toBeNull();
  await vi.advanceTimersByTimeAsync(99);
  // A keystroke inside the window restarts it, so only the settled query is searched.
  answer('vel');
  await vi.advanceTimersByTimeAsync(99);
  expect(search).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(search).toHaveBeenCalledExactlyOnceWith('vel', runs[0]!.signal, expect.any(Function));
  expect(answer('vel')).toBeNull();

  // The next edit aborts the run still out, and that run's late result is dropped.
  answer('veld');
  await vi.advanceTimersByTimeAsync(100);
  expect(search).toHaveBeenLastCalledWith('veld', runs[1]!.signal, expect.any(Function));
  expect(runs[0]!.signal.aborted).toBe(true);
  runs[0]!.settle.resolve(['Veldspar']);
  await vi.advanceTimersByTimeAsync(0);
  expect(answer('veld')).toBeNull();
  runs[1]!.settle.resolve(['Veldspar', 'Dense Veldspar']);
  await vi.advanceTimersByTimeAsync(0);
  expect(answer('veld')).toEqual({ query: 'veld', result: ['Veldspar', 'Dense Veldspar'] });

  // A rejected run keeps the last answer, still tagged with the query it answered.
  answer('velds');
  await vi.advanceTimersByTimeAsync(100);
  runs[2]!.settle.reject(new Error('source down'));
  await vi.advanceTimersByTimeAsync(0);
  expect(answer('velds')).toEqual({ query: 'veld', result: ['Veldspar', 'Dense Veldspar'] });

  // Unmounting aborts the run still out.
  answer('veldsp');
  await vi.advanceTimersByTimeAsync(100);
  expect(runs[3]!.signal.aborted).toBe(false);
  rt.unmount();
  expect(runs[3]!.signal.aborted).toBe(true);
  vi.useRealTimers();
});

test('field hits are one shared frozen empty list before the first answer, then the latest answer whatever it answered', async () => {
  vi.useFakeTimers();
  rt.unmount();
  const search = vi.fn(async (query: string) => [`${query} hit`]);
  const hits = (query: string) => rt.render(useSourceSearch<string>, query, search, 50);

  const empty = hits('tri');
  expect(empty).toEqual([]);
  expect(Object.isFrozen(empty)).toBe(true);
  rt.unmount();
  expect(hits('tri')).toBe(empty);

  await vi.advanceTimersByTimeAsync(50);
  expect(hits('tri')).toEqual(['tri hit']);
  // While the next query waits out its debounce, the last hits stay.
  expect(hits('trit')).toEqual(['tri hit']);
  search.mockRejectedValueOnce(new Error('source down'));
  await vi.advanceTimersByTimeAsync(50);
  expect(hits('trit')).toEqual(['tri hit']);
  rt.unmount();
  vi.useRealTimers();
});

test('a paste searches at once however little it changes, and an edit after it still waits', async () => {
  vi.useFakeTimers();
  rt.unmount();
  const { search, runs } = heldSearch();
  const enter = async (query: string, pasted: boolean, wait = 0) => {
    rt.render(useSearchAnswer<string[]>, query, search, 100, Boolean, pasted);
    await vi.advanceTimersByTimeAsync(wait);
  };
  const searched = () => search.mock.calls.map(([query]) => query);
  await enter('Pilot 01', true);
  await enter('Pilot 02', true);
  expect(searched()).toEqual(['Pilot 01', 'Pilot 02']);
  expect(runs[0]!.signal.aborted).toBe(true);

  // An edit that leaves the query as it was, such as a trailing space, keeps the pasted search running.
  await enter('Pilot 02', false, 100);
  expect(runs[1]!.signal.aborted).toBe(false);
  expect(search).toHaveBeenCalledTimes(2);

  // Typed text waits, however much of it arrives at once, and the paste before it does not carry over.
  await enter('Pilot 021', false, 99);
  await enter('Pilot 0215 Alt', false, 99);
  expect(search).toHaveBeenCalledTimes(2);
  expect(runs[1]!.signal.aborted).toBe(true);
  await enter('Pilot 0215 Alt', false, 1);
  expect(searched().at(-1)).toBe('Pilot 0215 Alt');
  rt.unmount();
  vi.useRealTimers();
});

test('remote searches cancel on edit and only reuse fresh matches from the same field and source', async () => {
  vi.useFakeTimers();
  rt.unmount();
  const { search, runs } = heldSearch();
  const hasHits = (hits: string[]) => hits.length > 0;
  const answer = (query: string, source = search) => rt.render(useSearchAnswer<string[]>, query, source, 100, hasHits);
  answer('abc');
  await vi.advanceTimersByTimeAsync(100);
  answer('abcd');
  expect(runs[0]!.signal.aborted).toBe(true);
  runs[0]!.settle.resolve(['stale']);
  await vi.advanceTimersByTimeAsync(100);
  runs[1]!.settle.resolve([]);
  await vi.advanceTimersByTimeAsync(0);
  expect(answer('abcd')?.result).toEqual([]);
  answer('abc');
  await vi.advanceTimersByTimeAsync(100);
  expect(search).toHaveBeenCalledTimes(3);
  runs[2]!.settle.resolve(['match']);
  await vi.advanceTimersByTimeAsync(0);
  answer('abcd');
  await vi.advanceTimersByTimeAsync(100);
  expect(search).toHaveBeenCalledTimes(4);
  const other = heldSearch();
  answer('abc', other.search);
  await vi.advanceTimersByTimeAsync(100);
  expect(other.search).toHaveBeenCalledOnce();
  answer('abc');
  await vi.advanceTimersByTimeAsync(0);
  expect(answer('abc')?.result).toEqual(['match']);
  await vi.advanceTimersByTimeAsync(16_000);
  answer('ab');
  answer('abc');
  await vi.advanceTimersByTimeAsync(100);
  expect(search).toHaveBeenCalledTimes(5);
  rt.unmount();
  vi.useRealTimers();
});

test('shows partial answers and ignores superseded publications even during the next debounce', async () => {
  vi.useFakeTimers();
  rt.unmount();
  const { search, runs } = heldSearch();
  const hits = (query: string) => rt.render(useSourceSearch<string>, query, search, 100);

  hits('a');
  await vi.advanceTimersByTimeAsync(100);
  runs[0]!.publish(['local']);
  expect(hits('a')).toEqual(['local']);
  hits('ab');
  expect(runs[0]!.signal.aborted).toBe(true);
  runs[0]!.publish(['stale']);
  expect(hits('ab')).toEqual(['local']);
  await vi.advanceTimersByTimeAsync(100);
  runs[1]!.publish(['new']);
  runs[0]!.settle.resolve(['late']);
  await vi.advanceTimersByTimeAsync(0);
  expect(hits('ab')).toEqual(['new']);
  runs[1]!.settle.resolve(['new', 'sites']);
  await vi.advanceTimersByTimeAsync(0);
  expect(hits('ab')).toEqual(['new', 'sites']);
  rt.unmount();
  vi.useRealTimers();
});
