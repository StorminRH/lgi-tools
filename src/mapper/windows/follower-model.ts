import { sameFields } from '@/lib/equality';
import { clamp } from '@/lib/math';
import { SYSTEM_DISC_SIZE } from '../canvas/disc-chrome';
import { endpointFrame, frameCenter, type MeasuredNode } from '../canvas/edge-geometry';
import {
  BROWSER_FRAME_SCHEDULER,
  createFrameCoalescer,
  observeSize,
  type FrameScheduler,
  type SizeObserver,
} from '../lib/frame-coalescer';
import { pointToward } from '../lib/geometry';
import { roundedLeaderPath } from './leader-path';

export interface FollowerState {
  readonly domNode: HTMLElement | null;
  readonly transform: readonly [number, number, number];
  readonly nodeLookup: ReadonlyMap<string, MeasuredNode>;
}

export interface NodeFollowerStore {
  readonly getState: () => FollowerState;
  readonly subscribe: (
    listener: (state: FollowerState, previous: FollowerState) => void,
  ) => () => void;
}

export interface ScreenSize {
  readonly width: number;
  readonly height: number;
}

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

export interface AnchoredLeader {
  /** Rounded path from the disc rim to the card edge, drawn in that order. */
  readonly d: string;
  readonly start: ScreenPoint;
  readonly end: ScreenPoint;
}

export interface FollowerWrite {
  readonly transform: string;
  readonly side: CardAnchorSide;
  /** Where the leader meets the card's near edge, measured down from its top. */
  readonly attachY: number;
  readonly leader: AnchoredLeader | null;
}

const CARD_VIEWPORT_PADDING = 16;

/** Horizontal clearance between the disc rim and the card's near edge. */
const CARD_ANCHOR_GAP = 44;

/**
 * Minimum distance the card's attach point sits above (or below) the disc
 * centre. It grows with the disc so the 45° run off the rim stays visible
 * when zoomed in.
 */
const CARD_ANCHOR_RISE = 32;

const CARD_RISE_PAST_RIM = 12;

function anchorRise(discRadius: number): number {
  return Math.max(CARD_ANCHOR_RISE, discRadius + CARD_RISE_PAST_RIM);
}

/** Keeps a leader clear of the card's rounded corners. */
const CARD_ATTACH_INSET = 18;

/**
 * A card opens from its middle, so its leader lands there, and stays there
 * while the card's content arrives. Once open the card keeps that spot:
 * expanding a section grows it downward instead of sliding the row out from
 * under the pointer.
 */
function attachOffset(cardHeight: number, held: number | null): number {
  return held === null
    ? cardHeight / 2
    : Math.max(CARD_ATTACH_INSET, Math.min(held, cardHeight - CARD_ATTACH_INSET));
}

const LEADER_MIN_RUN = 10;

const LEADER_CORNER_RADIUS = 8;

export type CardAnchorSide = 'left' | 'right';

export type CardAnchorLift = 'up' | 'down';

export const NODE_CARD_FALLBACK: ScreenSize = { width: 288, height: 208 };

const LAYER_SIZE_FALLBACK: ScreenSize = { width: 1440, height: 900 };

function anchoredFollowerWrite(
  screenAnchor: ScreenPoint,
  card: ScreenSize,
  layer: ScreenSize,
  side: CardAnchorSide | null,
  lift: CardAnchorLift | null,
  discRadius: number,
  attachY: number,
): {
  readonly write: FollowerWrite;
  readonly side: CardAnchorSide;
  readonly lift: CardAnchorLift;
} {
  const placement = placeAnchoredCard({
    anchor: screenAnchor,
    card,
    viewport: layer,
    side,
    lift,
    discRadius,
    attachY,
  });
  return {
    write: {
      transform: `translate(${placement.left}px, ${placement.top}px)`,
      side: placement.side,
      attachY,
      leader: placement.leader,
    },
    side: placement.side,
    lift: placement.lift,
  };
}

/**
 * The callout from a disc to its card: off the rim at 45° until level with
 * the card's attach point, then straight into the card's near edge. When the card is
 * level with the disc it is a single horizontal run.
 */
export function anchoredLeader(input: {
  readonly anchor: ScreenPoint;
  readonly attach: ScreenPoint;
  readonly side: CardAnchorSide;
  readonly discRadius: number;
}): AnchoredLeader | null {
  const { anchor, attach, side, discRadius } = input;
  const sx = side === 'right' ? 1 : -1;
  const reach = (attach.x - anchor.x) * sx;
  if (reach - discRadius < LEADER_MIN_RUN) return null;

  const rise = attach.y - anchor.y;
  const diagonal = Math.min(Math.abs(rise), reach - LEADER_MIN_RUN);
  const elbow: ScreenPoint = { x: anchor.x + sx * diagonal, y: attach.y };
  const bend = Math.abs(rise) >= 1 && diagonal > discRadius;
  const aim = bend ? elbow : attach;
  const start = pointToward(anchor, aim, discRadius) ?? anchor;
  const end: ScreenPoint = bend ? attach : { x: attach.x, y: start.y };
  const points = bend ? [start, elbow, end] : [start, end];
  return { d: roundedLeaderPath(points, LEADER_CORNER_RADIUS), start, end };
}

/**
 * Up when the card fits above the disc, down otherwise. The previous choice
 * sticks while it still fits, so small pans do not flip the card, but it
 * gives way once the disc nears the edge it would be clamped against.
 */
function chooseLift(
  preferred: CardAnchorLift | null,
  anchor: ScreenPoint,
  rise: number,
  attachY: number,
  cardHeight: number,
  viewportHeight: number,
  padding: number,
): CardAnchorLift {
  const fits = (lift: CardAnchorLift) => {
    const top = anchor.y + (lift === 'up' ? -rise : rise) - attachY;
    return lift === 'up' ? top >= padding : top + cardHeight <= viewportHeight - padding;
  };
  if (preferred !== null && fits(preferred)) return preferred;
  if (fits('up')) return 'up';
  if (fits('down')) return 'down';
  return preferred ?? 'up';
}

export function placeAnchoredCard(input: {
  readonly anchor: ScreenPoint;
  readonly card: ScreenSize;
  readonly viewport: ScreenSize;
  readonly gap?: number;
  readonly padding?: number;
  readonly discRadius?: number;
  readonly side?: CardAnchorSide | null;
  readonly lift?: CardAnchorLift | null;
  /** The attach point, measured down from the card's top. Its middle by default. */
  readonly attachY?: number;
}): {
  readonly left: number;
  readonly top: number;
  readonly leader: AnchoredLeader | null;
  readonly side: CardAnchorSide;
  readonly lift: CardAnchorLift;
} {
  const gap = input.gap ?? CARD_ANCHOR_GAP;
  const padding = input.padding ?? CARD_VIEWPORT_PADDING;
  const radius = input.discRadius ?? 0;
  const { anchor, card, viewport, attachY = card.height / 2 } = input;

  const side: CardAnchorSide =
    input.side ?? (anchor.x >= viewport.width / 2 ? 'left' : 'right');
  const rise = anchorRise(radius);
  const lift = chooseLift(input.lift ?? null, anchor, rise, attachY, card.height, viewport.height, padding);
  let left = side === 'left'
    ? anchor.x - radius - gap - card.width
    : anchor.x + radius + gap;
  let top = anchor.y + (lift === 'up' ? -rise : rise) - attachY;

  const maxLeft = Math.max(padding, viewport.width - card.width - padding);
  const maxTop = Math.max(padding, viewport.height - card.height - padding);
  left = clamp(left, padding, maxLeft);
  top = clamp(top, padding, maxTop);

  const leader = anchoredLeader({
    anchor,
    attach: { x: side === 'right' ? left : left + card.width, y: top + attachY },
    side,
    discRadius: radius,
  });
  return { left, top, leader, side, lift };
}

function measureCardSize(
  element: HTMLElement,
  fallback: ScreenSize,
): ScreenSize {
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  if (width <= 0 || height <= 0) return fallback;
  return { width, height };
}

function measureLayerSize(domNode: HTMLElement | null): ScreenSize {
  if (domNode === null) return LAYER_SIZE_FALLBACK;
  const width = domNode.clientWidth;
  const height = domNode.clientHeight;
  if (width <= 0 || height <= 0) return LAYER_SIZE_FALLBACK;
  return { width, height };
}

export function applyFollowerWrite(
  card: HTMLElement,
  leaderPath: SVGPathElement | null,
  leaderToken: SVGCircleElement | null,
  payload: FollowerWrite,
): void {
  card.style.setProperty('--map-window-transform', payload.transform);
  card.style.setProperty('--map-reveal-y', `${payload.attachY}px`);
  card.dataset.anchorSide = payload.side;
  if (leaderPath === null) return;
  if (payload.leader === null) {
    leaderPath.setAttribute('visibility', 'hidden');
    leaderToken?.setAttribute('visibility', 'hidden');
    return;
  }
  leaderPath.setAttribute('d', payload.leader.d);
  leaderPath.setAttribute('visibility', 'visible');
  if (leaderToken !== null) {
    leaderToken.setAttribute('cx', String(payload.leader.start.x));
    leaderToken.setAttribute('cy', String(payload.leader.start.y));
    leaderToken.setAttribute('visibility', 'visible');
  }
}

export interface FollowerBaseline {
  readonly anchorId: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly tx: number;
  readonly ty: number;
  readonly zoom: number;
  readonly cardWidth: number;
  readonly cardHeight: number;
  readonly layerWidth: number;
  readonly layerHeight: number;
  readonly side: CardAnchorSide;
  readonly lift: CardAnchorLift;
  readonly attachY: number;
}

export interface FollowerDecision {
  readonly write: FollowerWrite;
  readonly baseline: FollowerBaseline;
}

export function computeFollowerTransform(
  baseline: FollowerBaseline | null,
  anchorId: string,
  viewport: readonly [number, number, number],
  anchor: MeasuredNode | undefined,
  card: ScreenSize,
  layer: ScreenSize,
  opening = false,
): FollowerDecision | null {
  const frame = endpointFrame(anchor);
  if (frame === null) return null;
  const center = frameCenter(frame);

  const held = baseline !== null && baseline.anchorId === anchorId ? baseline : null;
  const attachY = attachOffset(card.height, opening ? null : held?.attachY ?? null);

  const [tx, ty, zoom] = viewport;
  const placed = anchoredFollowerWrite(
    {
      x: tx + center.x * zoom,
      y: ty + center.y * zoom,
    },
    card,
    layer,
    held?.side ?? null,
    held?.lift ?? null,
    (SYSTEM_DISC_SIZE / 2) * zoom,
    attachY,
  );
  const next: FollowerBaseline = {
    anchorId,
    x: frame.x,
    y: frame.y,
    width: frame.width,
    height: frame.height,
    tx,
    ty,
    zoom,
    cardWidth: card.width,
    cardHeight: card.height,
    layerWidth: layer.width,
    layerHeight: layer.height,
    side: placed.side,
    lift: placed.lift,
    attachY,
  };
  if (baseline !== null && sameFields(baseline, next)) return null;

  return {
    write: placed.write,
    baseline: next,
  };
}

function armFollower(
  store: NodeFollowerStore,
  evaluate: (state: FollowerState) => void,
  scheduler: FrameScheduler,
): () => void {
  let latest = store.getState();
  let disposed = false;
  const frame = createFrameCoalescer(() => {
    if (!disposed) evaluate(latest);
  }, scheduler);

  evaluate(latest);

  const unsubscribe = store.subscribe((state) => {
    latest = state;
    frame.request();
  });

  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    frame.cancel();
  };
}

function armSizedFollower(
  store: NodeFollowerStore,
  card: HTMLElement,
  evaluate: (state: FollowerState) => void,
  scheduler: FrameScheduler,
  sizeObserver: SizeObserver,
): () => void {
  let layerObserved: HTMLElement | null = null;
  let stopLayerObserve: (() => void) | null = null;

  const run = () => {
    evaluate(store.getState());
  };

  const disposeArm = armFollower(
    store,
    (state) => {
      if (state.domNode !== null && state.domNode !== layerObserved) {
        stopLayerObserve?.();
        layerObserved = state.domNode;
        stopLayerObserve = sizeObserver(state.domNode, run);
      }
      evaluate(state);
    },
    scheduler,
  );
  const stopCardObserve = sizeObserver(card, run);

  return () => {
    disposeArm();
    stopCardObserve();
    stopLayerObserve?.();
  };
}

function createDecidedFollower<Baseline>(
  store: NodeFollowerStore,
  card: HTMLElement,
  fallback: ScreenSize,
  decide: (
    state: FollowerState,
    baseline: Baseline | null,
    card: ScreenSize,
    layer: ScreenSize,
  ) => { readonly write: FollowerWrite; readonly baseline: Baseline } | null,
  write: (payload: FollowerWrite) => void,
  scheduler: FrameScheduler,
  sizeObserver: SizeObserver,
): () => void {
  let baseline: Baseline | null = null;
  return armSizedFollower(
    store,
    card,
    (state) => {
      if (state.domNode === null) return;
      const decision = decide(
        state,
        baseline,
        measureCardSize(card, fallback),
        measureLayerSize(state.domNode),
      );
      if (decision === null) return;
      baseline = decision.baseline;
      write(decision.write);
    },
    scheduler,
    sizeObserver,
  );
}

/** Whether the card is still playing its opening animation. A finished fade that holds its last frame is still listed. */
function isOpening(card: HTMLElement): boolean {
  return card.dataset.closing === undefined
    && card.getAnimations().some((animation) => animation.playState === 'running');
}

export function createNodeFollower(
  store: NodeFollowerStore,
  anchorId: string,
  card: HTMLElement,
  write: (payload: FollowerWrite) => void,
  scheduler: FrameScheduler = BROWSER_FRAME_SCHEDULER,
  sizeObserver: SizeObserver = observeSize,
): () => void {
  return createDecidedFollower<FollowerBaseline>(
    store,
    card,
    NODE_CARD_FALLBACK,
    (state, baseline, cardSize, layer) =>
      computeFollowerTransform(
        baseline,
        anchorId,
        state.transform,
        state.nodeLookup.get(anchorId),
        cardSize,
        layer,
        isOpening(card),
      ),
    write,
    scheduler,
    sizeObserver,
  );
}
