'use client';

import { createContext, useCallback, useContext, useEffect, type ReactNode } from 'react';
import { toast } from '@/components/ui/toast';
import { getPreferencesEndpoint, putPreferenceEndpoint } from '@/data/preferences/api-contract';
import { processPreferencesResponse } from '@/data/preferences/parse-server-preferences';
import { createClientStore, useClientStore } from '@/lib/client-store';
import { useAuth } from '@/platform/auth/components/AuthProvider';
import { currentReadIdentity, useReadIdentity } from '@/platform/auth/read-identity';
import { apiFetch } from '@/transport/api-client';
import {
  PREFERENCES,
  RETIRED_PREFERENCE_KEYS,
  peekLocalPreference,
  pruneRetiredPreferences,
  writeLocalPreference,
  type PreferenceDef,
} from '@/lib/preferences';

// An optional surface may have no registered preference. Its fallback is read-only.
const unregistered = createClientStore<unknown>(undefined);
const readyStore = createClientStore(false);
const stores = new Map(PREFERENCES.map(def => [def.key, createClientStore<unknown>(undefined)]));

function publish(values: ReadonlyMap<string, unknown>) {
  for (const [key, store] of stores) store.set(values.get(key));
  readyStore.set(true);
}

type SetPreference = <T>(def: PreferenceDef<T>, value: T) => void;

const PreferencesContext = createContext<SetPreference | null>(null);

function readLocalValues(): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const def of PREFERENCES) {
    const local = peekLocalPreference(def);
    if (local !== undefined) out.set(def.key, local);
  }
  return out;
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  // AuthProvider's settled flag, not better-auth's isPending: a signed-out
  // refetch on window focus must not rebuild every preference consumer.
  const { loading } = useAuth();
  // The id alone, so switching characters on one account does not refetch.
  const userId = useReadIdentity()?.userId ?? null;

  useEffect(() => {
    if (loading) return;
    let alive = true;

    if (RETIRED_PREFERENCE_KEYS.length > 0) pruneRetiredPreferences();
    if (!userId) {
      publish(readLocalValues());
      return;
    }

    readyStore.set(false);
    void apiFetch(getPreferencesEndpoint).then((res) => {
      if (!alive) return;
      const { reconciled, toSeed } = processPreferencesResponse(res, readLocalValues());
      publish(reconciled);
      for (const key of toSeed) {
        void apiFetch(putPreferenceEndpoint, { body: { key, value: reconciled.get(key) } });
      }
    });
    return () => {
      alive = false;
    };
  }, [loading, userId]);

  const set = useCallback(function set<T>(def: PreferenceDef<T>, value: T): void {
    const store = stores.get(def.key);
    if (!store) return;
    const parsed = def.schema.safeParse(value);
    if (!parsed.success) return;
    store.set(parsed.data);
    writeLocalPreference(def, parsed.data);
    if (currentReadIdentity() !== null) {
      void apiFetch(putPreferenceEndpoint, { body: { key: def.key, value: parsed.data } }).then((result) => {
        if (!result.ok) toast.error('Save failed');
      });
    }
  }, []);

  return <PreferencesContext.Provider value={set}>{children}</PreferencesContext.Provider>;
}

/** Whether this visitor's preferences have been read, so a list can wait instead of showing empty. */
export function usePreferencesReady(): boolean {
  return useClientStore(readyStore);
}

export function usePreference<T>(def: PreferenceDef<T>): readonly [T, (value: T) => void] {
  const set = useContext(PreferencesContext);
  // Local and server reads validate before publishing, as does the setter.
  const raw = useClientStore(stores.get(def.key) ?? unregistered) as T | undefined;
  const value = raw === undefined ? def.fallback : raw;
  const setValue = useCallback((next: T) => set?.(def, next), [set, def]);
  return [value, setValue] as const;
}
