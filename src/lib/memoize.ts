/**
 * The promise pending under `key` in `inFlight`, or a new one from `start`
 * when there is none. The entry is removed when it settles, so nothing
 * (result or rejection) is cached: the next call after that starts again.
 * The caller owns the map, so it decides what one shared request spans.
 */
export function shareInFlight<K, V>(inFlight: Map<K, Promise<V>>, key: K, start: () => Promise<V>): Promise<V> {
  const pending = inFlight.get(key);
  if (pending !== undefined) return pending;
  const request = start().finally(() => {
    if (inFlight.get(key) === request) inFlight.delete(key);
  });
  inFlight.set(key, request);
  return request;
}

/**
 * Concurrent calls with the same key share one pending promise. The entry is
 * removed when it settles, so nothing (result or rejection) is cached: the
 * next call after that loads again.
 */
export function singleFlight<K, V>(load: (key: K) => Promise<V>): (key: K) => Promise<V> {
  const inFlight = new Map<K, Promise<V>>();
  return (key) => shareInFlight(inFlight, key, () => load(key));
}

interface SharedRead<T> {
  readonly result: Promise<T>;
  readonly controller: AbortController;
  readers: number;
}

/**
 * Like singleFlight, for reads that can be cancelled. Each reader brings its
 * own signal, and the shared request is cancelled only once every reader has
 * left. One that leaves early still gets the result, so it checks its signal.
 */
export function shareCancellable<V>(
  load: (key: string, signal: AbortSignal) => Promise<V>,
): (key: string, signal: AbortSignal) => Promise<V> {
  const inFlight = new Map<string, SharedRead<V>>();
  const open = (key: string): SharedRead<V> => {
    const controller = new AbortController();
    const forget = () => {
      if (inFlight.get(key) === read) inFlight.delete(key);
    };
    const read: SharedRead<V> = { controller, readers: 0, result: load(key, controller.signal).finally(forget) };
    controller.signal.addEventListener('abort', forget, { once: true });
    inFlight.set(key, read);
    return read;
  };
  return (key, signal) => {
    const read = inFlight.get(key) ?? open(key);
    read.readers += 1;
    const leave = () => {
      read.readers -= 1;
      if (read.readers === 0) read.controller.abort();
    };
    signal.addEventListener('abort', leave, { once: true });
    return read.result.finally(() => signal.removeEventListener('abort', leave));
  };
}

/**
 * One call per argument for the life of the returned function. The promise is
 * kept before it settles and never evicted, so a rejection is shared too. Build
 * a fresh wrapper for each run or phase that should read again.
 */
export function memoizeAsync<A, R>(fn: (arg: A) => Promise<R>): (arg: A) => Promise<R> {
  const pending = new Map<A, Promise<R>>();
  return (arg) => {
    const hit = pending.get(arg);
    if (hit !== undefined) return hit;
    const result = fn(arg);
    pending.set(arg, result);
    return result;
  };
}
