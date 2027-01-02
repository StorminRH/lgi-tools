'use client';

import {
  ReactFlow,
  useOnViewportChange,
  type Edge,
  type EdgeMouseHandler,
  type NodeChange,
  type NodeMouseHandler,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useLayoutEffect, useMemo, useRef, type MouseEvent, type ReactNode } from 'react';
import { useStyleProperties } from '@/components/ui/use-style-ref';
import { motionCssProperties, type MotionConfig } from '../motion/motion-contract';
import { CHAIN_EDGE_TYPE, ChainLinkEdge } from './ChainLinkEdge';
import { ChainViewportContext } from './ChainViewportContext';
import { CHAIN_NODE_TYPE, SystemNode, type ChainNode } from './SystemNode';

const NODE_TYPES = { [CHAIN_NODE_TYPE]: SystemNode };
const EDGE_TYPES = { [CHAIN_EDGE_TYPE]: ChainLinkEdge };

const DEFAULT_EDGE_OPTIONS = { type: CHAIN_EDGE_TYPE };

const PRO_OPTIONS = { hideAttribution: true } as const;

// Atlas links are straight. Measure the clipped segment in client coordinates
// so zoom, pan and the extra hit area beyond a short link's ends are accounted for.
function linkDistance(path: SVGPathElement, x: number, y: number): number | null {
  const matrix = path.getScreenCTM();
  if (matrix === null) return null;
  const start = path.getPointAtLength(0).matrixTransform(matrix);
  const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const span = dx * dx + dy * dy;
  const projection = (x - start.x) * dx + (y - start.y) * dy;
  const t = span === 0 ? 0 : Math.max(0, Math.min(1, projection / span));
  return Math.hypot(x - start.x - t * dx, y - start.y - t * dy);
}

// React Flow dispatches to the last painted edge when transparent strokes overlap.
function menuEdge(event: MouseEvent, hit: Edge, edges: readonly Edge[]): Edge {
  const { currentTarget, clientX, clientY } = event;
  if (event.target === currentTarget) return hit;
  const layer = currentTarget.closest('.react-flow__edges');
  if (layer === null) return hit;
  const paths = currentTarget.ownerDocument.elementsFromPoint(clientX, clientY)
    .filter((el): el is SVGPathElement =>
      el.matches('path.react-flow__edge-interaction') && layer.contains(el));
  if (paths.length < 2) return hit;

  const original = paths.find(path => currentTarget.contains(path));
  if (!original) return hit;
  let best = linkDistance(original, clientX, clientY);
  if (best === null) return hit;
  let nearestId = hit.id;
  for (const path of paths) {
    if (path === original) continue;
    const id = path.closest('.react-flow__edge.selectable')?.getAttribute('data-id');
    if (!id) continue;
    const distance = linkDistance(path, clientX, clientY);
    if (distance !== null && distance < best) {
      nearestId = id;
      best = distance;
    }
  }
  if (nearestId === hit.id) return hit;
  return edges.find(edge => edge.id === nearestId && edge.selectable !== false) ?? hit;
}

function ChainViewportMove({ listeners }: { readonly listeners: Set<() => void> }) {
  useOnViewportChange({
    onChange: () => {
      for (const listener of listeners) listener();
    },
  });
  return null;
}

export interface ChainSurfaceProps {
  readonly nodes: readonly ChainNode[];
  readonly edges: readonly Edge[];
  readonly onNodesChange?: (changes: NodeChange<ChainNode>[]) => void;
  readonly onNodeClick?: NodeMouseHandler<ChainNode>;
  readonly onNodeContextMenu?: NodeMouseHandler<ChainNode>;
  readonly onEdgeContextMenu?: EdgeMouseHandler;
  readonly motion?: MotionConfig;
  readonly children?: ReactNode;
}

export function ChainSurface({
  nodes,
  edges,
  onNodesChange,
  onNodeClick,
  onNodeContextMenu,
  onEdgeContextMenu,
  motion,
  children,
}: ChainSurfaceProps) {
  const motionProperties = useMemo(
    () => (motion === undefined ? null : motionCssProperties(motion)),
    [motion],
  );
  const scopeRef = useStyleProperties<HTMLDivElement>(motionProperties);
  const viewportMoveListeners = useMemo(() => new Set<() => void>(), []);
  const edgesRef = useRef(edges);
  useLayoutEffect(() => { edgesRef.current = edges; }, [edges]);
  const handleEdgeMenu = useCallback<EdgeMouseHandler>((event, edge) => {
    onEdgeContextMenu?.(event, menuEdge(event, edge, edgesRef.current));
  }, [onEdgeContextMenu]);

  return (
    <div ref={scopeRef} data-map-motion-scope className="h-full w-full">
      <ChainViewportContext.Provider value={viewportMoveListeners}>
        <ReactFlow
          nodes={nodes as ChainNode[]}
          edges={edges as Edge[]}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          minZoom={0.2}
          maxZoom={2.5}
          defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
          proOptions={PRO_OPTIONS}
          deleteKeyCode={null}
          disableKeyboardA11y
          nodesDraggable={false}
          onlyRenderVisibleElements
          onNodesChange={onNodesChange}
          onNodeClick={onNodeClick}
          onNodeContextMenu={onNodeContextMenu}
          onEdgeContextMenu={onEdgeContextMenu && handleEdgeMenu}
          className="bg-transparent!"
        >
          <ChainViewportMove listeners={viewportMoveListeners} />
          {children}
        </ReactFlow>
      </ChainViewportContext.Provider>
    </div>
  );
}
