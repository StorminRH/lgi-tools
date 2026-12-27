'use client';

import { useEffect } from 'react';
import type { Id } from '@/data/convex/data-model';
import { useUniverseAssets } from '@/data/eve-data/use-universe-assets';
import {
  bindConnectionSetters,
  connectionLifecycleActions,
  type ConnectionAuthoringApi,
} from './connection-authoring-api';
import { connectionEditorMode } from '../authoring/connection-editor-mode';
import { originLeadOptions } from './origin-leads';
import type {
  ConnectionDetail,
  ConnectionEditorDetail,
  UnresolvedHoleSummary,
} from '../chain/connection-detail';
import { SignatureEditor } from './SignatureEditor';
import { doorLeadsTo } from '@/data/maps/connection-door-destinations';
import { destinationReadout } from './system-readout';

function editedConnection(
  connectionId: Id<'mapConnections'> | null,
  resolved: ReadonlyMap<string, ConnectionDetail>,
  unresolved: readonly UnresolvedHoleSummary[],
): ConnectionEditorDetail | null {
  if (connectionId === null) return null;
  return (
    resolved.get(connectionId)
    ?? unresolved.find((hole) => hole.connectionId === connectionId)
    ?? null
  );
}

export interface ActiveSignatureEditorProps {
  readonly mapId: string;
  readonly connectionId: Id<'mapConnections'> | null;
  readonly anchorSignatureId?: string | null;
  readonly connectionDetails: ReadonlyMap<string, ConnectionDetail>;
  readonly unresolvedHoles: readonly UnresolvedHoleSummary[];
  readonly authoring: ConnectionAuthoringApi;
  readonly now: number;
  readonly onClose: () => void;
  readonly closing?: boolean;
}

export function ActiveSignatureEditor({
  mapId,
  connectionId,
  anchorSignatureId = null,
  connectionDetails,
  unresolvedHoles,
  authoring,
  now,
  onClose,
  closing,
}: ActiveSignatureEditorProps) {
  const connection = editedConnection(
    connectionId,
    connectionDetails,
    unresolvedHoles,
  );
  const selection = connectionEditorMode(connection, now);
  const assets = useUniverseAssets();
  const systemInfo = assets?.systemInfo ?? null;
  const destination = destinationReadout(
    connection === null
      ? null
      : doorLeadsTo(
          connection.fromSystemId,
          connection.toSystemId,
          'from',
          connection.from,
        ),
    systemInfo,
  );
  const originLeads = originLeadOptions(
    connection,
    [...connectionDetails.values()],
    systemInfo,
  );

  useEffect(() => {
    if (connectionId !== null && selection === null) onClose();
  }, [connectionId, selection, onClose]);

  if (selection === null) return null;
  return (
    <ActiveSignatureEditorView
      anchorSignatureId={anchorSignatureId}
      authoring={authoring}
      destination={destination}
      edited={selection.connection}
      mapId={mapId}
      mode={selection.mode}
      now={now}
      onClose={onClose}
      closing={closing}
      originLeads={originLeads}
    />
  );
}

function ActiveSignatureEditorView({
  anchorSignatureId,
  authoring,
  destination,
  edited,
  mapId,
  mode,
  now,
  onClose,
  closing,
  originLeads,
}: {
  readonly anchorSignatureId: string | null;
  readonly authoring: ConnectionAuthoringApi;
  readonly destination: ReturnType<typeof destinationReadout>;
  readonly edited: ConnectionEditorDetail;
  readonly mapId: string;
  readonly mode: NonNullable<ReturnType<typeof connectionEditorMode>>['mode'];
  readonly now: number;
  readonly onClose: () => void;
  readonly closing?: boolean;
  readonly originLeads: ReturnType<typeof originLeadOptions>;
}) {
  const lifecycle = connectionLifecycleActions({
    mapId,
    connectionId: edited.connectionId,
    authoring,
    onDone: onClose,
    stub:
      edited.toSystemId === null && edited.from.signatureId !== null
        ? {
            systemId: edited.fromSystemId,
            signatureId: edited.from.signatureId,
          }
        : null,
  });
  return (
    <SignatureEditor
      connection={edited}
      anchorSignatureId={anchorSignatureId}
      mode={mode}
      now={now}
      destination={destination}
      originLeads={originLeads}
      setters={bindConnectionSetters(mapId, authoring)(edited)}
      onDelete={lifecycle.remove}
      onRestore={lifecycle.restore}
      onClose={onClose}
      closing={closing}
    />
  );
}
