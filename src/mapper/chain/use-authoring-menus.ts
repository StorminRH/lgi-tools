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

const NO_MENU: Pick<AuthoringMenus, 'nodeMenu' | 'edgeMenu'> = { nodeMenu: null, edgeMenu: null };

function connectionPanel(connectionId: Id<'mapConnections'> | null): ScannerPanelTarget {
  return connectionId === null ? null : { kind: 'connection', connectionId, signatureId: null };
}

/** A site card is for reading, so it stays open for someone who can't edit. */
function readOnlyPanel(target: ScannerPanelTarget): ScannerPanelTarget {
  return target?.kind === 'connection' ? null : target;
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
  const [menu, setMenu] = useState(NO_MENU);
  const [panelTarget, setTarget] = useState<ScannerPanelTarget>(null);

  const [prevCanEdit, setPrevCanEdit] = useState(canEdit);
  if (prevCanEdit !== canEdit) {
    setPrevCanEdit(canEdit);
    if (canEdit !== true) {
      setMenu(NO_MENU);
      setTarget(readOnlyPanel);
    }
  }

  const setPanelTarget = useCallback((target: ScannerPanelTarget) => {
    if (target !== null) deselectNodes();
    setTarget(target);
  }, [deselectNodes]);
  const openMenu = useCallback((next: Partial<typeof NO_MENU>) => {
    deselectNodes();
    setTarget(null);
    setMenu({ ...NO_MENU, ...next });
  }, [deselectNodes]);
  const openNodeMenu = useCallback((nodeMenu: NodeMenuAnchor) => openMenu({ nodeMenu }), [openMenu]);
  const openEdgeMenu = useCallback((edgeMenu: EdgeMenuAnchor) => openMenu({ edgeMenu }), [openMenu]);
  const closeNodeMenu = useCallback(() => setMenu((open) => ({ ...open, nodeMenu: null })), []);
  const closeEdgeMenu = useCallback(() => setMenu((open) => ({ ...open, edgeMenu: null })), []);
  const closePanel = useCallback(() => setTarget(null), []);
  const setEditingConnectionId = useCallback(
    (connectionId: Id<'mapConnections'> | null) => setPanelTarget(connectionPanel(connectionId)),
    [setPanelTarget],
  );

  return {
    ...menu,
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
