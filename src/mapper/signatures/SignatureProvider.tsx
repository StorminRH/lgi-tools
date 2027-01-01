'use client';

import { useMemo, type ReactNode } from 'react';
import type { Id } from '@/data/convex/data-model';
import type {
  AwaitingJumpSummary,
  ConnectionDetail,
  UnresolvedHoleSummary,
} from '../chain/connection-detail';
import type { PasteTarget } from '../tracking/tracked-system';
import { ActiveScannerPanel } from './ActiveScannerPanel';
import {
  bindConnectionSetters,
  type ConnectionAuthoringApi,
} from './connection-authoring-api';
import {
  SignatureDataProvider,
  type ScannerPanelTarget,
} from './signature-context';
import { SignatureWindow } from './SignatureWindow';
import { useIdentifySignature } from './use-identify-signature';
import { useSignatureJumpFlow } from './use-signature-jump-flow';
import { useSignatureMissingFlow } from './use-signature-missing-flow';
import { GlanceMarkIndexProvider } from './use-glance-mark-index';
import { useSignaturePage } from './use-signature-page';
import { useSignaturePanel } from './use-signature-panel';

export function SignatureProvider({ children, ...config }: {
  readonly mapId: string;
  readonly scannerSystemId: number | null;
  readonly pasteTarget: PasteTarget;
  readonly onScannerChosen: (characterId: number) => void;
  readonly canEdit: boolean;
  readonly connectionDetails: ReadonlyMap<Id<'mapConnections'>, ConnectionDetail>;
  readonly unresolvedHoles: readonly UnresolvedHoleSummary[];
  readonly awaitingJumps: readonly AwaitingJumpSummary[];
  readonly authoring: ConnectionAuthoringApi;
  readonly panelTarget: ScannerPanelTarget;
  readonly onPanelTargetChange: (target: ScannerPanelTarget) => void;
  readonly children: ReactNode;
}) {
  const { mapId, scannerSystemId, connectionDetails, unresolvedHoles } = config;
  const { rows, complete } = useSignaturePage(
    mapId,
    scannerSystemId,
    connectionDetails,
    unresolvedHoles,
  );
  const signatureData = useMemo(
    () => ({
      mapId, scannerSystemId, scannerRows: rows, connectionDetails, unresolvedHoles,
    }),
    [mapId, scannerSystemId, rows, connectionDetails, unresolvedHoles],
  );

  return (
    <SignatureDataProvider value={signatureData}>
      <GlanceMarkIndexProvider mapId={mapId}>{children}</GlanceMarkIndexProvider>
      <ScannerWindows {...config} rows={rows} complete={complete} />
    </SignatureDataProvider>
  );
}

// The scanner's clock, jump prompts and paste state change independently of
// the shared rows. Keep those updates local to the two scanner windows.
function ScannerWindows(
  props: Omit<Parameters<typeof SignatureProvider>[0], 'children'> & ReturnType<typeof useSignaturePage>,
) {
  const {
    mapId, scannerSystemId, connectionDetails, unresolvedHoles, awaitingJumps, canEdit,
    authoring, panelTarget, onPanelTargetChange, rows, complete,
  } = props;
  const missing = useSignatureMissingFlow(props);
  const identifyRow = useIdentifySignature(mapId);
  const { jumpResolution, pickJumpCandidate, dismissResolution } = useSignatureJumpFlow(
    mapId,
    canEdit,
    connectionDetails,
    unresolvedHoles,
    awaitingJumps,
  );
  const panel = useSignaturePanel({
    onPanelTargetChange,
    clockActive: rows.length > 0 || panelTarget !== null,
  });

  const originLeadConnections = useMemo(() => [...connectionDetails.values()], [connectionDetails]);
  const connectionSetters = useMemo(
    () => bindConnectionSetters(mapId, authoring),
    [mapId, authoring],
  );

  return (
    <>
      <SignatureWindow
        scannerSystemId={scannerSystemId}
        rows={rows}
        missingIds={missing.highlightIds}
        missingCount={missing.missingIds.size}
        canEdit={canEdit}
        complete={complete}
        now={panel.now}
        onDismissMissing={missing.dismissMissing}
        onRemoveMissing={missing.removeMissingRows}
        jumpResolution={jumpResolution}
        onPickJumpCandidate={pickJumpCandidate}
        onDismissJump={dismissResolution}
        pendingPaste={missing.pendingPaste}
        onChooseScanner={missing.chooseScanner}
        onCancelPendingPaste={missing.cancelPendingPaste}
        onIdentify={identifyRow}
        onOpenTarget={onPanelTargetChange}
        originLeadConnections={originLeadConnections}
        bindConnectionSetters={connectionSetters}
      />
      <ActiveScannerPanel
        mapId={mapId}
        panelTarget={panelTarget}
        canEdit={canEdit}
        connectionDetails={connectionDetails}
        unresolvedHoles={unresolvedHoles}
        authoring={authoring}
        now={panel.now}
        onClose={panel.closePanel}
      />
    </>
  );
}
