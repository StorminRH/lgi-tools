'use client';

import { createContext, useContext } from 'react';
import { useKeyedValue, type KeyedStore } from '../lib/keyed-store';
import type { OutboundArrow } from './pilot-path';

export const EMPTY_OUTBOUND_ARROWS: ReadonlyMap<string, OutboundArrow> = new Map();

export const OutboundArrowContext =
  createContext<KeyedStore<string, OutboundArrow> | null>(null);

export function useOutboundArrow(edgeId: string): OutboundArrow | null {
  return useKeyedValue(useContext(OutboundArrowContext), edgeId) ?? null;
}
