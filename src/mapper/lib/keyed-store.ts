'use client';

import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { getOrInsertComputed } from '@/lib/array';

type Listener = () => void;

export interface KeyedStore<K, V> {
  readonly get: (key: K) => V | undefined;
  readonly getInitial: (key: K) => V | undefined;
  readonly subscribe: (key: K, listener: Listener) => () => void;
}

export function createKeyedStore<K, V>(
  initial: ReadonlyMap<K, V>,
  equal: (a: V, b: V) => boolean = Object.is,
) {
  const current = new Map(initial);
  const listeners = new Map<K, Set<Listener>>();

  return {
    get: (key: K) => current.get(key),
    getInitial: (key: K) => initial.get(key),
    subscribe(key: K, listener: Listener) {
      const group = getOrInsertComputed(listeners, key, () => new Set<Listener>());
      group.add(listener);
      return () => {
        group.delete(listener);
        if (group.size === 0 && listeners.get(key) === group) listeners.delete(key);
      };
    },
    publish(next: ReadonlyMap<K, V>) {
      const changed = new Set<K>();
      for (const key of current.keys()) {
        if (!next.has(key)) {
          current.delete(key);
          changed.add(key);
        }
      }
      for (const [key, value] of next) {
        const held = current.get(key);
        if (held !== undefined && equal(held, value)) continue;
        current.set(key, value);
        changed.add(key);
      }
      // Commit the whole move before notifying either endpoint.
      for (const key of changed) {
        listeners.get(key)?.forEach((notify) => notify());
      }
    },
  };
}

export function useKeyedStore<K, V>(
  values: ReadonlyMap<K, V>,
  equal: (a: V, b: V) => boolean,
): KeyedStore<K, V> {
  const [store] = useState(() => createKeyedStore(values, equal));
  useLayoutEffect(() => { store.publish(values); }, [store, values]);
  return store;
}

export function useKeyedValue<K, V>(store: KeyedStore<K, V> | null, key: K) {
  const subscribe = useCallback(
    (notify: Listener) => store?.subscribe(key, notify) ?? (() => {}),
    [store, key],
  );
  const snapshot = () => store?.get(key);
  return useSyncExternalStore(subscribe, snapshot, () => store?.getInitial(key));
}
