'use client';

import { useContext, useMemo, type ReactNode } from 'react';
import { sameFields } from '@/lib/equality';
import { useKeyedStore } from '../lib/keyed-store';
import type { Neighbours } from '@/lib/graph';
import type { ChainEdge } from '../chain/nodes';
import {
  EMPTY_OUTBOUND_ARROWS,
  OutboundArrowContext,
} from './outbound-arrow-context';
import { PilotKeyContext } from './presence-context';
import {
  deriveOutboundArrows,
  edgeIdOfPairIndex,
  parseArrowPilotKey,
} from './pilot-path';

export interface OutboundArrowProviderProps {
  readonly drawnSystemIds: ReadonlySet<number>;
  readonly edges: readonly ChainEdge[];
  readonly neighboursOf: Neighbours;
  readonly children: ReactNode;
}

export function OutboundArrowProvider({
  drawnSystemIds,
  edges,
  neighboursOf,
  children,
}: OutboundArrowProviderProps) {
  const pilotKey = useContext(PilotKeyContext);
  const edgeIdOfPair = useMemo(() => edgeIdOfPairIndex(edges), [edges]);
  const arrows = useMemo(() => {
    if (pilotKey === '') return EMPTY_OUTBOUND_ARROWS;
    const derived = deriveOutboundArrows({
      pilotSystems: parseArrowPilotKey(pilotKey),
      drawnSystemIds,
      neighbours: neighboursOf,
      edgeIdOfPair,
    });
    return derived.size === 0 ? EMPTY_OUTBOUND_ARROWS : derived;
  }, [pilotKey, drawnSystemIds, edgeIdOfPair, neighboursOf]);

  const store = useKeyedStore(arrows, sameFields);
  return <OutboundArrowContext value={store}>{children}</OutboundArrowContext>;
}
