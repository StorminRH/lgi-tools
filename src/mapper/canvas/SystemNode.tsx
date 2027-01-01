'use client';

import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { cn } from '@/components/ui/cn';
import { useStyleProperty } from '@/components/ui/use-style-ref';
import { systemSecurityClass } from '@/data/eve-data/security';
import {
  systemClassificationReadout,
  systemDestinationClassReadout,
  systemDestinationHintReadout,
} from '@/data/eve-data/system-identity';
import {
  destinationHintSoleClassId,
  type WormholeDestinationHint,
  type WormholeEffect,
} from '@/data/eve-data/wormhole-contract';
import { useUniverseAssets } from '@/data/eve-data/use-universe-assets';
import type { NodeMotion } from '../motion/motion-contract';
import { IntelIcon } from '../windows/IntelIcon';
import { isDerivedNode, kspaceCaptionOffset, nodeCaptionKind } from './disc-chrome';
import { SystemIntelMarks } from './SystemIntelMarks';
import { ChainViewportContext } from './ChainViewportContext';
import type { DiscBody } from './wormhole/palette';
import { WormholeVisual } from './wormhole/WormholeVisual';

export type ChainNodeData = {
  name: string;
  className: string | null;
  security?: number | null;
  whClassId?: number | null;
  effect?: WormholeEffect | null;
  destinationHint?: WormholeDestinationHint | null;
  motion?: NodeMotion;
  halo?: { readonly ring: number; readonly fogged: boolean };
  stub?:
    | {
        readonly connectionId: string;
        readonly fromSystemId: number;
        readonly signatureId: string;
      }
    | {
        readonly staticId: string;
        readonly fromSystemId: number;
        readonly code: string;
        readonly className: string;
        readonly whClassId: number;
      };
};

export type ChainNode = Node<ChainNodeData, 'chainSystem'>;

export const CHAIN_NODE_TYPE = 'chainSystem';

const CENTER_HANDLE_CLASS =
  'left-1/2! top-1/2! -translate-x-1/2! -translate-y-1/2! opacity-0 pointer-events-none';

export function nodeMotionClass(motion: NodeMotion | undefined): string | null {
  if (motion === undefined) return null;
  if (motion.phase === 'entering') return 'map-node-enter';
  return motion.heavy === true ? 'map-node-exit-heavy' : 'map-node-exit';
}

function nodePresentation(data: ChainNodeData) {
  const stub = data.stub !== undefined;
  const staticStub = data.stub !== undefined && 'staticId' in data.stub;
  const fogged = data.halo?.fogged === true;
  const exiting = data.motion !== undefined && data.motion.phase !== 'entering';
  return {
    stub,
    staticStub,
    fogged,
    derived: isDerivedNode(data),
    exiting,
    chromeClass: fogged || stub || exiting ? null : 'pointer-events-auto nopan',
  } as const;
}

export function chipFontSizePx(
  scrollWidth: number,
  clientWidth: number,
  basePx: number,
  minPx = 8,
): number {
  if (!(basePx > 0) || clientWidth <= 0 || scrollWidth <= clientWidth) {
    return basePx;
  }
  return Math.max(minPx, (basePx * clientWidth) / scrollWidth);
}

const pendingChips = new Set<HTMLSpanElement>();

function fitChips() {
  const chips = [...pendingChips];
  pendingChips.clear();
  for (const chip of chips) chip.style.removeProperty('--chip-fs');
  const sizes = chips.map((chip) => {
    const base = Number.parseFloat(getComputedStyle(chip).fontSize);
    const fitted = chipFontSizePx(chip.scrollWidth, chip.clientWidth, base);
    return { chip, base, fitted };
  });
  for (const { chip, base, fitted } of sizes) {
    if (fitted < base) chip.style.setProperty('--chip-fs', `${fitted}px`);
  }
}

export function scheduleChipFit(chip: HTMLSpanElement) {
  if (pendingChips.size === 0) queueMicrotask(fitChips);
  pendingChips.add(chip);
  return () => { pendingChips.delete(chip); };
}

function ClassificationChip({
  label,
  tone,
}: {
  readonly label: string;
  readonly tone: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    return scheduleChipFit(el);
  }, [label]);
  return (
    <span
      ref={ref}
      data-chain-node-classification
      className={cn(
        'min-w-0 max-w-full overflow-hidden whitespace-nowrap px-0.5 font-ui font-bold uppercase leading-none tracking-optical',
        tone,
      )}
    >
      {label}
    </span>
  );
}

function nodeClassification(data: ChainNodeData, stub: boolean) {
  if (stub) {
    return (
      systemDestinationClassReadout(data.whClassId ?? null)
      ?? systemDestinationHintReadout(data.destinationHint ?? null)
    );
  }
  return systemClassificationReadout({
    security: data.security ?? null,
    whClassId: data.whClassId ?? null,
  });
}

interface BodyFacts {
  readonly whClassId: number | null;
  readonly effect: WormholeEffect | null;
  readonly security: number | null;
  readonly hint: WormholeDestinationHint | null;
  readonly stub: boolean;
}

function paintedBody({ whClassId, effect, security, hint, stub }: BodyFacts): DiscBody | null {
  const classId = whClassId ?? (stub && hint !== null ? destinationHintSoleClassId(hint) : null);
  if (classId !== null && systemSecurityClass(null, classId) === 'wormhole') {
    return { kind: 'wormhole', classId, effect };
  }
  if (stub) return classId === null ? { kind: 'wormhole', classId: null, effect: null } : null;
  return security === null ? null : { kind: 'planet', security };
}

function usePaintedBody(data: ChainNodeData, stub: boolean): DiscBody | null {
  const whClassId = data.whClassId ?? null;
  const effect = data.effect ?? null;
  const security = data.security ?? null;
  const hint = data.destinationHint ?? null;
  return useMemo(
    () => paintedBody({ whClassId, effect, security, hint, stub }),
    [whClassId, effect, security, hint, stub],
  );
}

const DISC_BODY_CLASS: Readonly<Record<DiscBody['kind'], string>> = {
  wormhole: 'map-node-disc-wormhole',
  planet: 'map-node-disc-planet',
};

function NodeDisc({
  derived,
  chromeClass,
  isConnectable,
  classification,
  stub,
  systemId,
  body,
  active,
  paused,
  seed,
}: {
  readonly derived: boolean;
  readonly chromeClass: string | null;
  readonly isConnectable: boolean | undefined;
  readonly classification: { readonly label: string; readonly tone: string } | null;
  readonly stub: boolean;
  readonly systemId: number;
  readonly body: DiscBody | null;
  readonly active: boolean;
  readonly paused: boolean;
  readonly seed: string;
}) {
  return (
    <div
      className={cn(
        'map-node-disc absolute left-1/2 top-1/2 flex size-[55px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border-idle bg-section',
        derived && 'border-dashed',
        body !== null && DISC_BODY_CLASS[body.kind],
        chromeClass,
      )}
    >
      {body !== null ? (
        <WormholeVisual body={body} active={active} paused={paused} seed={seed} />
      ) : null}
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={isConnectable}
        className={CENTER_HANDLE_CLASS}
      />
      {classification !== null ? (
        <ClassificationChip
          label={classification.label}
          tone={classification.tone}
        />
      ) : null}
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={isConnectable}
        className={CENTER_HANDLE_CLASS}
      />
      {stub ? null : <SystemIntelMarks systemId={systemId} />}
    </div>
  );
}

// The caption sits above the disc. The offset is constant, but it stays in
// disc-chrome rather than CSS, which owns the disc size and gap it is built from.
const KSPACE_CAPTION_OFFSET = kspaceCaptionOffset();
const KSPACE_CAPTION_TRANSFORM = `translate(-50%, -100%) translate(${KSPACE_CAPTION_OFFSET.x}px, ${KSPACE_CAPTION_OFFSET.y}px)`;

function KnownSpaceCaption({
  systemId,
  text,
  chromeClass,
}: {
  readonly systemId: number;
  readonly text: string;
  readonly chromeClass: string | null;
}) {
  const ref = useStyleProperty<HTMLDivElement>('--kspace-caption-transform', KSPACE_CAPTION_TRANSFORM);
  const assets = useUniverseAssets();
  const info = assets?.systemInfo(systemId);
  const hub = assets?.hubJumps(systemId)[0];
  return (
    <div
      ref={ref}
      className="absolute left-1/2 top-1/2 flex w-full flex-col [transform:var(--kspace-caption-transform)]"
    >
      {hub?.jumps != null ? (
        <span data-chain-node-hub className="flex items-center justify-center gap-1 font-data text-micro text-intel-market">
          <IntelIcon kind="market" className="size-icon-sm" />{hub.name} {hub.jumps}
        </span>
      ) : null}
      <span
        data-chain-node-name
        className={cn(
          'min-w-0 truncate px-1 text-center font-ui text-nav font-bold leading-none text-name',
          chromeClass,
        )}
      >
        {text}
      </span>
      {info?.regionName ? (
        <span className="min-w-0 truncate px-1 text-center font-data text-micro leading-none text-muted">
          {info.regionName}
        </span>
      ) : null}
    </div>
  );
}

type NodePresentation = ReturnType<typeof nodePresentation>;

function NodeHeader({
  id,
  data,
  chromeClass,
}: {
  readonly id: string;
  readonly data: ChainNodeData;
  readonly chromeClass: string | null;
}) {
  if (nodeCaptionKind(data) === 'kspace') {
    return (
      <KnownSpaceCaption
        systemId={Number(id)}
        text={data.name}
        chromeClass={chromeClass}
      />
    );
  }
  return (
    <span
      data-chain-node-name
      className={cn(
        'absolute inset-x-1 top-1 truncate text-center font-ui text-nav font-bold text-name',
        chromeClass,
      )}
    >
      {data.name}
    </span>
  );
}

function nodeMarkers(presentation: NodePresentation, selected: boolean | undefined) {
  return {
    'data-chain-node-selected': selected === true || undefined,
    'aria-hidden': presentation.fogged || undefined,
    'data-chain-node-derived': presentation.derived || undefined,
    'data-chain-node-fogged': presentation.fogged || undefined,
    'data-chain-node-stub': presentation.stub || undefined,
    'data-chain-node-static-stub': presentation.staticStub || undefined,
  } as const;
}

function nodeRootClass(presentation: NodePresentation, motion: NodeMotion | undefined): string {
  return cn(
    'relative h-full w-full',
    presentation.derived && (presentation.fogged ? 'opacity-0' : 'opacity-75'),
    nodeMotionClass(motion),
  );
}

/** Drops a stale hover once the viewport moves the node out from under the pointer. */
function useViewportHoverRelease(
  hovered: boolean,
  viewportMoveListeners: Set<() => void> | null,
  rootRef: RefObject<HTMLDivElement | null>,
  setHovered: (hovered: boolean) => void,
): void {
  useEffect(() => {
    if (!hovered || viewportMoveListeners === null) return;
    const release = () => {
      const node = rootRef.current;
      if (node !== null && !node.matches(':hover')) setHovered(false);
    };
    viewportMoveListeners.add(release);
    return () => {
      viewportMoveListeners.delete(release);
    };
  }, [hovered, viewportMoveListeners, rootRef, setHovered]);
}

function SystemNodeComponent({ id, data, isConnectable, selected, dragging }: NodeProps<ChainNode>) {
  const rootRef = useRef<HTMLDivElement>(null);
  const viewportMoveListeners = useContext(ChainViewportContext);
  const [hovered, setHovered] = useState(false);
  const presentation = nodePresentation(data);
  const { stub, derived, fogged, exiting, chromeClass } = presentation;
  const classification = nodeClassification(data, stub);
  const body = usePaintedBody(data, stub);
  const paused = dragging === true || fogged || stub || exiting;
  const active = hovered || selected === true;
  useViewportHoverRelease(hovered, viewportMoveListeners, rootRef, setHovered);
  return (
    <div
      ref={rootRef}
      data-chain-node
      {...nodeMarkers(presentation, selected)}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onPointerCancel={() => setHovered(false)}
      className={nodeRootClass(presentation, data.motion)}
    >
      <NodeHeader id={id} data={data} chromeClass={chromeClass} />
      <NodeDisc
        derived={derived}
        chromeClass={chromeClass}
        isConnectable={isConnectable}
        classification={classification}
        stub={stub}
        systemId={Number(id)}
        body={body}
        active={active}
        paused={paused}
        seed={id}
      />
    </div>
  );
}

export const SystemNode = memo(SystemNodeComponent);
