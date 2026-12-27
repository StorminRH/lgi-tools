'use client';

import { useCallback, useMemo, useState } from 'react';
import { api } from '@/data/convex/api';
import type { Id } from '@/data/convex/data-model';
import { useLiveValue } from '@/data/convex/use-live-value';
import { useUniverseAssets } from '@/data/eve-data/use-universe-assets';
import type {
  AwaitingJumpSummary,
  ConnectionDetail,
  UnresolvedHoleSummary,
} from '../chain/connection-detail';
import { answerAndAnnounce } from './connection-authoring-api';
import {
  jumpAnswerTarget,
  pendingJumpResolution,
  type JumpResolutionCandidate,
} from './jump-resolution';

export function useSignatureJumpFlow(
  mapId: string,
  canEdit: boolean,
  connectionDetails: ReadonlyMap<Id<'mapConnections'>, ConnectionDetail>,
  unresolvedHoles: readonly UnresolvedHoleSummary[],
  awaitingJumps: readonly AwaitingJumpSummary[],
) {
  const assets = useUniverseAssets();
  const tracking = useLiveValue(api.mapTrackingLive.forMap, { mapId });
  const ownCharacterIds = useMemo(
    () => new Set(tracking?.ownTrackedCharacterIds ?? []),
    [tracking?.ownTrackedCharacterIds],
  );
  const [dismissedResolutions, setDismissedResolutions] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const jumpResolution = useMemo(
    () =>
      canEdit
        ? pendingJumpResolution(
            connectionDetails,
            unresolvedHoles,
            dismissedResolutions,
            assets?.systemInfo ?? null,
            ownCharacterIds,
            awaitingJumps,
          )
        : null,
    [
      assets,
      awaitingJumps,
      canEdit,
      connectionDetails,
      dismissedResolutions,
      ownCharacterIds,
      unresolvedHoles,
    ],
  );
  const dismissResolution = useCallback((dismissalKey: string) => {
    setDismissedResolutions((previous) =>
      new Set(previous).add(dismissalKey),
    );
  }, []);
  const pickJumpCandidate = useCallback(
    (candidate: JumpResolutionCandidate) => {
      if (jumpResolution === null) return;
      const { connectionId, dismissalKey } = jumpResolution;
      void answerAndAnnounce({
        mapId,
        connectionId,
        targetConnectionId: jumpAnswerTarget(candidate),
        dismiss: () => dismissResolution(dismissalKey),
      });
    },
    [dismissResolution, jumpResolution, mapId],
  );
  return { jumpResolution, pickJumpCandidate, dismissResolution };
}
