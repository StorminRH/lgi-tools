'use client';

import { createContext, useContext } from 'react';
import { useKeyedValue, type KeyedStore } from '../lib/keyed-store';
import type { SystemPresence } from './presence-model';

export const PilotKeyContext = createContext('');
export const MapPresenceContext = createContext<KeyedStore<number, SystemPresence> | null>(null);

export function useSystemPresence(systemId: number): SystemPresence | null {
  return useKeyedValue(useContext(MapPresenceContext), systemId) ?? null;
}
