'use client';

import type { ConnectionAuthoringApi } from './connection-authoring-api';
import { ActiveSignatureEditor } from './ActiveSignatureEditor';
import { ActiveSiteViewer } from './ActiveSiteViewer';
import { useLingering } from '../windows/use-lingering';
import type { ScannerPanelTarget } from './signature-context';
import type {
  ConnectionDetail,
  UnresolvedHoleSummary,
} from '../chain/connection-detail';

export interface ActiveScannerPanelProps {
  readonly mapId: string;
  readonly panelTarget: ScannerPanelTarget;
  readonly canEdit: boolean;
  readonly connectionDetails: ReadonlyMap<string, ConnectionDetail>;
  readonly unresolvedHoles: readonly UnresolvedHoleSummary[];
  readonly authoring: ConnectionAuthoringApi;
  readonly now: number;
  readonly onClose: () => void;
}

export function ActiveScannerPanel({
  mapId,
  panelTarget,
  canEdit,
  connectionDetails,
  unresolvedHoles,
  authoring,
  now,
  onClose,
}: ActiveScannerPanelProps) {
  const { shown, closing } = useLingering(panelTarget);
  // Keyed by what is open, so each card plays its whole opening.
  if (shown?.kind === 'site') {
    return (
      <ActiveSiteViewer
        key={`site:${shown.signatureId}:${shown.siteId}`}
        siteId={shown.siteId}
        signatureId={shown.signatureId}
        onClose={onClose}
        closing={closing}
      />
    );
  }
  // Canvas menus open connections without row gating, and edit rights can
  // drop while a target is open, so the editor checks canEdit itself.
  if (shown?.kind === 'connection' && canEdit) {
    return (
      <ActiveSignatureEditor
        key={`connection:${shown.signatureId}:${shown.connectionId}`}
        mapId={mapId}
        connectionId={shown.connectionId}
        anchorSignatureId={shown.signatureId}
        connectionDetails={connectionDetails}
        unresolvedHoles={unresolvedHoles}
        authoring={authoring}
        now={now}
        onClose={onClose}
        closing={closing}
      />
    );
  }
  return null;
}
