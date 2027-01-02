'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { sameItems } from '@/lib/array';
import { useKeyedStore, useKeyedValue, type KeyedStore } from '../lib/keyed-store';
import { api } from '@/data/convex/api';
import { useDrainedPages } from '@/data/convex/use-drained-pages';
import type { SigGroup } from '@/data/maps/scan-parse';
import {
  glanceMarkIndex,
  type GlanceBucket,
} from './signature-model';

const GLANCE_PAGE_SIZE = 100;

const NO_MARKS: readonly GlanceBucket[] = [];

const GlanceMarkIndexContext = createContext<KeyedStore<
  number,
  readonly GlanceBucket[]
> | null>(null);

export function GlanceMarkIndexProvider({
  mapId,
  children,
}: {
  readonly mapId: string;
  readonly children?: ReactNode;
}) {
  const pages = useDrainedPages(
    api.mapScan.watchMapGlanceGroups,
    { mapId },
    GLANCE_PAGE_SIZE,
  );
  const next = useMemo(
    () =>
      glanceMarkIndex(
        pages.rows.map((row) => ({
          systemId: row.systemId,
          group: row.group as SigGroup,
        })),
      ),
    [pages.rows],
  );
  const index = useKeyedStore(next, sameItems);
  return (
    <GlanceMarkIndexContext.Provider value={index}>
      {children}
    </GlanceMarkIndexContext.Provider>
  );
}

export function useGlanceMarks(systemId: number): readonly GlanceBucket[] {
  const index = useContext(GlanceMarkIndexContext);
  return useKeyedValue(index, systemId) ?? NO_MARKS;
}
