'use client';

import { useStore, useStoreApi } from '@xyflow/react';
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useEscapeDismiss } from '@/components/ui/popup-open';
import { sameItems } from '@/lib/array';
import { useClientCommitted } from '@/lib/use-client-committed';
import type { ChainNode } from '../canvas/SystemNode';
import { createNodeFollower, type NodeFollowerStore } from './follower-model';
import { MapWindow } from './MapWindow';
import {
  MapWindowLeader,
  type MapWindowLeaderHandle,
} from './MapWindowLeader';
import {
  bringToFront,
  deriveSurfaces,
  reconcileStack,
  type MapWindowId,
} from './window-model';
import {
  SystemIntelligenceBody,
  SystemTitleAccessory,
} from './SystemIntelligenceBody';
import { useClosingFocus } from './use-closing-focus';
import { useLingering } from './use-lingering';
import { useOutsideDismiss } from './use-outside-dismiss';
import { useSystemLabel } from './use-system-label';

/** Clicking a system moves the card there, so React Flow handles that click. */
const SYSTEM_NODE_SELECTOR = '.react-flow__node';

function useSelectedSystemIds(): readonly number[] {
  return useStore(
    (state) =>
      state.nodes
        .filter((node) => node.selected)
        .map((node) => Number(node.id)),
    sameItems,
  );
}

function useWindowStack(liveIds: readonly MapWindowId[]) {
  const [stack, setStack] = useState<readonly MapWindowId[]>([]);
  const renderedStack = reconcileStack(stack, liveIds);
  if (!sameItems(stack, renderedStack)) setStack(renderedStack);

  const activate = (id: MapWindowId) => {
    setStack((current) => bringToFront(reconcileStack(current, liveIds), id));
  };

  return { renderedStack, activate };
}

function useNodeFollower(
  store: NodeFollowerStore,
  summaryId: number | null,
  cardRef: React.RefObject<HTMLDivElement | null>,
  leaderRef: React.RefObject<MapWindowLeaderHandle | null>,
): void {
  useLayoutEffect(() => {
    const element = cardRef.current;
    const leader = leaderRef.current;
    if (summaryId === null || element === null) {
      leader?.hide();
      return;
    }
    const dispose = createNodeFollower(
      store,
      String(summaryId),
      element,
      (payload) => {
        const liveLeader = leaderRef.current;
        if (liveLeader !== null) {
          liveLeader.apply(element, payload);
          return;
        }
        element.style.setProperty('--map-window-transform', payload.transform);
      },
    );
    return () => {
      dispose();
      leader?.hide();
    };
  }, [cardRef, leaderRef, store, summaryId]);
}

function dockTitle(title: string | undefined, dockSystemId: number): string {
  return title ?? String(dockSystemId);
}

function DockSurface({
  visible,
  dockSystemId,
  title,
  titleLead,
  stackIndex,
}: {
  readonly visible: boolean;
  readonly dockSystemId: number | null;
  readonly title: string | undefined;
  readonly titleLead: ReactNode;
  readonly stackIndex: number;
}) {
  if (!visible || dockSystemId === null) return null;
  return (
    <MapWindow
      windowId="dock"
      title={dockTitle(title, dockSystemId)}
      titleAccessory={<SystemTitleAccessory systemId={dockSystemId} />}
      titleLead={titleLead}
      placement={{ kind: 'docked' }}
      appearance="overlay"
      stackIndex={stackIndex}
      showCloseButton={false}
      onClose={() => undefined}
      onActivate={() => undefined}
    >
      <SystemIntelligenceBody systemId={dockSystemId} />
    </MapWindow>
  );
}

function SummarySurface({
  summaryId,
  closing,
  title,
  stackIndex,
  cardRef,
  onClose,
  onActivate,
}: {
  readonly summaryId: number | null;
  readonly closing: boolean;
  readonly title: string | undefined;
  readonly stackIndex: number;
  readonly cardRef: React.RefObject<HTMLDivElement | null>;
  readonly onClose: () => void;
  readonly onActivate: () => void;
}) {
  if (summaryId === null) return null;
  return (
    <MapWindow
      ref={cardRef}
      windowId="summary"
      title={title ?? String(summaryId)}
      titleAccessory={<SystemTitleAccessory systemId={summaryId} />}
      placement={{ kind: 'node-anchored', systemId: summaryId }}
      closing={closing}
      stackIndex={stackIndex}
      onClose={onClose}
      showCloseButton={false}
      onActivate={onActivate}
    >
      <SystemIntelligenceBody systemId={summaryId} />
    </MapWindow>
  );
}

export interface MapWindowLayerProps {
  readonly dockSystemId: number | null;
  /** Rendered before the dock title (the dock character picker). */
  readonly dockTitleLead?: ReactNode;
  readonly onDeselect: () => void;
  /** Closes whatever card is open when a system's preview takes its place. */
  readonly onPreviewOpen: () => void;
}

export function MapWindowLayer(props: MapWindowLayerProps) {
  const mounted = useClientCommitted();
  if (!mounted) {
    return (
      <div
        data-map-window-layer
        className="pointer-events-none absolute inset-0 z-float"
      />
    );
  }
  return <MountedMapWindowLayer {...props} />;
}

function MountedMapWindowLayer({
  dockSystemId,
  dockTitleLead,
  onDeselect,
  onPreviewOpen,
}: MapWindowLayerProps) {
  const store = useStoreApi<ChainNode>();
  const boxSelectActive = useStore((state) => state.userSelectionActive);
  const selectedIds = useSelectedSystemIds();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const leaderRef = useRef<MapWindowLeaderHandle | null>(null);
  const { surfaces: liveIds, summarySystemId } = deriveSurfaces({
    dockSystemId,
    selectedIds,
    boxSelectActive,
  });
  const { renderedStack, activate } = useWindowStack(liveIds);
  const card = useLingering(summarySystemId);
  const dockTitleName = useSystemLabel(dockSystemId)?.name;
  const summaryTitle = useSystemLabel(card.shown)?.name;
  const followerStore = useMemo<NodeFollowerStore>(
    () => ({
      getState: () => store.getState(),
      subscribe: (listener) => store.subscribe(listener),
    }),
    [store],
  );
  useNodeFollower(followerStore, card.shown, cardRef, leaderRef);
  useClosingFocus(cardRef, card.closing);
  // Follows the preview, not the selection: a box around several systems opens none.
  useLayoutEffect(() => {
    if (summarySystemId !== null) onPreviewOpen();
  }, [summarySystemId, onPreviewOpen]);
  useEscapeDismiss(onDeselect, { enabled: summarySystemId !== null });
  useOutsideDismiss(cardRef, onDeselect, {
    enabled: summarySystemId !== null,
    ignore: SYSTEM_NODE_SELECTOR,
  });

  const zIndex = (id: MapWindowId) => renderedStack.indexOf(id) + 1;

  return (
    <div
      data-map-window-layer
      className="pointer-events-none absolute inset-0 z-float"
    >
      <MapWindowLeader key={`leader-${card.shown}`} ref={leaderRef} closing={card.closing} />
      <DockSurface
        visible={liveIds.includes('dock')}
        dockSystemId={dockSystemId}
        title={dockTitleName}
        titleLead={dockTitleLead}
        stackIndex={zIndex('dock')}
      />
      <SummarySurface
        key={`card-${card.shown}`}
        summaryId={card.shown}
        closing={card.closing}
        title={summaryTitle}
        stackIndex={Math.max(1, zIndex('summary'))}
        cardRef={cardRef}
        onClose={onDeselect}
        onActivate={() => activate('summary')}
      />
    </div>
  );
}
