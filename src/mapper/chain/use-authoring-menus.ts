'use client';

import { useCallback, useState } from 'react';
import type { Id } from '@/data/convex/data-model';
import type { NodeMenuAnchor } from '../authoring/NodeAddMenu';
import type { EdgeMenuAnchor } from '../canvas/edge-menu';
import type { ScannerPanelTarget } from '../signatures/signature-context';

export interface AuthoringMenus {
  readonly nodeMenu: NodeMenuAnchor | null;
  readonly edgeMenu: EdgeMenuAnchor | null;
  readonly panelTarget: ScannerPanelTarget;
  readonly openNodeMenu: (anchor: NodeMenuAnchor) => void;
  readonly openEdgeMenu: (anchor: EdgeMenuAnchor) => void;
  readonly closeNodeMenu: () => void;
  readonly closeEdgeMenu: () => void;
  readonly closePanel: () => void;
  readonly setPanelTarget: (target: ScannerPanelTarget) => void;
  readonly setEditingConnectionId: (
    connectionId: Id<'mapConnections'> | null,
  ) => void;
}

/**
 * The map shows one card or menu at a time. Opening a panel or a menu here
 * clears the selected system, whose preview would sit under it, and a menu
 * closes the open panel. `closePanel` is for the other direction.
 */
export function useAuthoringMenus(
  canEdit: boolean | undefined,
  deselectNodes: () => void,
): AuthoringMenus {
  const [nodeMenu, setNodeMenu] = useState<NodeMenuAnchor | null>(null);
  const [edgeMenu, setEdgeMenu] = useState<EdgeMenuAnchor | null>(null);
  const [panelTarget, setTarget] = useState<ScannerPanelTarget>(null);

  const [prevCanEdit, setPrevCanEdit] = useState(canEdit);
  if (prevCanEdit !== canEdit) {
    setPrevCanEdit(canEdit);
    if (canEdit !== true) {
      setNodeMenu(null);
      setEdgeMenu(null);
      if (panelTarget?.kind === 'connection') setTarget(null);
    }
  }

  const setPanelTarget = useCallback((target: ScannerPanelTarget) => {
    if (target !== null) deselectNodes();
    setTarget(target);
  }, [deselectNodes]);
  const closeCards = useCallback(() => {
    deselectNodes();
    setTarget(null);
  }, [deselectNodes]);
  const openNodeMenu = useCallback((anchor: NodeMenuAnchor) => {
    closeCards();
    setEdgeMenu(null);
    setNodeMenu(anchor);
  }, [closeCards]);
  const openEdgeMenu = useCallback((anchor: EdgeMenuAnchor) => {
    closeCards();
    setNodeMenu(null);
    setEdgeMenu(anchor);
  }, [closeCards]);
  const closeNodeMenu = useCallback(() => setNodeMenu(null), []);
  const closeEdgeMenu = useCallback(() => setEdgeMenu(null), []);
  const closePanel = useCallback(() => setTarget(null), []);
  const setEditingConnectionId = useCallback(
    (connectionId: Id<'mapConnections'> | null) => {
      setPanelTarget(
        connectionId === null
          ? null
          : { kind: 'connection', connectionId, signatureId: null },
      );
    },
    [setPanelTarget],
  );

  return {
    nodeMenu,
    edgeMenu,
    panelTarget,
    openNodeMenu,
    openEdgeMenu,
    closeNodeMenu,
    closeEdgeMenu,
    closePanel,
    setPanelTarget,
    setEditingConnectionId,
  };
}
