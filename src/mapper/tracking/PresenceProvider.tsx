'use client';

import { useMemo, type ReactNode } from 'react';
import { api } from '@/data/convex/api';
import { useLiveValue } from '@/data/convex/use-live-value';
import { sameItems } from '@/lib/array';
import { sameFields } from '@/lib/equality';
import { useKeyedStore } from '../lib/keyed-store';
import { arrowPilotKey } from './pilot-path';
import { MapPresenceContext, PilotKeyContext } from './presence-context';
import { derivePresenceFromPayload } from './presence-model';
import { useMapCoverage } from './use-map-coverage';

export function MapPresenceProvider({
  mapId,
  children,
}: {
  readonly mapId: string;
  readonly children: ReactNode;
}) {
  const tracking = useLiveValue(api.mapTrackingLive.forMap, { mapId });
  const coverage = useMapCoverage(mapId);
  const presence = useMemo(
    () => derivePresenceFromPayload(tracking, coverage),
    [tracking, coverage],
  );

  const store = useKeyedStore(presence, (a, b) => sameItems(a.pilots, b.pilots, sameFields));
  const pilotKey = useMemo(
    () => arrowPilotKey(
      [...presence.keys()].sort((a, b) => a - b).map((systemId) => ({ systemId, live: true })),
    ),
    [presence],
  );

  return (
    <MapPresenceContext value={store}>
      <PilotKeyContext value={pilotKey}>{children}</PilotKeyContext>
    </MapPresenceContext>
  );
}
