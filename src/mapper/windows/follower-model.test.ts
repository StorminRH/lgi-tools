import { describe, expect, it, vi } from 'vitest';
import { SYSTEM_FRAME_HEIGHT, SYSTEM_FRAME_WIDTH } from '../canvas/disc-chrome';
import {
  NODE_CARD_FALLBACK,
  anchoredLeader,
  computeFollowerTransform,
  createNodeFollower,
  placeAnchoredCard,
  type FollowerBaseline,
  type FollowerState,
  type FollowerWrite,
} from './follower-model';

function node(x = 10, y = 20, width = 72, height = 72) {
  return {
    measured: { width, height },
    internals: { positionAbsolute: { x, y } },
  };
}

function declaredNode(x: number, y: number, width = 44, height = 44) {
  return {
    measured: {},
    internals: { positionAbsolute: { x, y } },
    width,
    height,
  };
}

function state(anchor = node()): FollowerState {
  return {
    domNode: {
      clientWidth: 800,
      clientHeight: 600,
    } as HTMLElement,
    transform: [100, 50, 2],
    nodeLookup: new Map([['2', anchor]]),
  };
}

function cardElement(size = NODE_CARD_FALLBACK): HTMLElement {
  return {
    offsetWidth: size.width,
    offsetHeight: size.height,
    style: { setProperty: vi.fn() },
    dataset: {},
    getAnimations: () => [],
  } as unknown as HTMLElement;
}

describe('placeAnchoredCard', () => {
  it('flips around the disc, sticks across the midline, and clamps into the padded viewport', () => {
    const card = { width: 288, height: 208 };
    const viewport = { width: 800, height: 600 };

    const left = placeAnchoredCard({
      anchor: { x: 700, y: 300 },
      card,
      viewport,
    });
    expect(left.side).toBe('left');
    expect(left.left).toBe(368);
    expect(left.top).toBe(164);
    expect(left.lift).toBe('up');

    const right = placeAnchoredCard({
      anchor: { x: 100, y: 300 },
      card,
      viewport,
    });
    expect(right.side).toBe('right');
    expect(right.left).toBe(144);
    expect(right.top).toBe(164);
    expect(right.lift).toBe('up');

    const pushed = placeAnchoredCard({
      anchor: { x: 700, y: 300 },
      card,
      viewport,
      side: right.side,
    });
    expect(pushed.side).toBe('right');
    expect(pushed.left).toBe(800 - 288 - 16);
    expect(pushed.leader).toBeNull();

    const low = placeAnchoredCard({
      anchor: { x: 100, y: 40 },
      card,
      viewport,
    });
    expect(low.lift).toBe('down');
    expect(low.top).toBe(16);

    // A remembered lift gives way once the disc is panned against that edge.
    const panned = placeAnchoredCard({ anchor: { x: 100, y: 40 }, card, viewport, lift: 'up' });
    expect(panned.lift).toBe('down');
    const kept = placeAnchoredCard({ anchor: { x: 100, y: 300 }, card, viewport, lift: 'down' });
    expect(kept.lift).toBe('down');

    const clamped = placeAnchoredCard({
      anchor: { x: 300, y: 10 },
      card,
      viewport: { width: 320, height: 600 },
    });
    expect(clamped.left).toBe(16);
    expect(clamped.top).toBe(16);
  });

  it('runs the callout off the rim at 45° into the middle of the card and drops it when covered', () => {
    expect(
      placeAnchoredCard({
        anchor: { x: 200, y: 200 },
        card: { width: 100, height: 100 },
        viewport: { width: 800, height: 600 },
        gap: 0,
        discRadius: 80,
      }).leader,
    ).toBeNull();

    const discRadius = 27.5;
    const placed = placeAnchoredCard({
      anchor: { x: 100, y: 300 },
      card: { width: 288, height: 208 },
      viewport: { width: 800, height: 600 },
      discRadius,
    });
    expect(placed.left).toBe(171.5);
    expect(placed.top).toBe(156.5);
    const leader = placed.leader;
    if (leader === null) throw new Error('expected a leader');
    expect(leader.end).toEqual({ x: 171.5, y: 260.5 });
    expect(Math.hypot(leader.start.x - 100, leader.start.y - 300)).toBeCloseTo(discRadius);
    expect(leader.start.x - 100).toBeCloseTo(300 - leader.start.y);
    expect(leader.d.startsWith('M ')).toBe(true);
    expect(leader.d).toContain(' Q ');

    const level = anchoredLeader({
      anchor: { x: 100, y: 300 },
      attach: { x: 200, y: 300 },
      side: 'right',
      discRadius,
    });
    expect(level?.start).toEqual({ x: 100 + discRadius, y: 300 });
    expect(level?.d).not.toContain(' Q ');

    const zoomed = placeAnchoredCard({
      anchor: { x: 400, y: 400 },
      card: { width: 288, height: 208 },
      viewport: { width: 1440, height: 900 },
      discRadius: 27.5 * 2.5,
    });
    expect(zoomed.leader).not.toBeNull();
    expect(zoomed.leader?.d).toContain(' Q ');
  });
});

describe('node follower model', () => {
  it('keeps the leader where it landed when the open card grows, and inside a card that shrinks', () => {
    const layer = { width: 1440, height: 900 };
    const at = (baseline: FollowerBaseline | null, anchorId: string, height: number, opening = false) =>
      computeFollowerTransform(baseline, anchorId, [0, 300, 1], node(), { width: 288, height }, layer, opening);

    const opened = at(null, '2', 200);
    expect(opened?.write.attachY).toBe(100);
    const grown = at(opened?.baseline ?? null, '2', 320);
    expect(grown?.write.attachY).toBe(100);
    expect(grown?.write.transform).toBe(opened?.write.transform);
    expect(at(opened?.baseline ?? null, '2', 80)?.write.attachY).toBe(62);
    // Content that arrives while the card opens moves the middle.
    expect(at(opened?.baseline ?? null, '2', 320, true)?.write.attachY).toBe(160);
    // Another system's card opens from its own middle.
    expect(at(opened?.baseline ?? null, '3', 320)?.write.attachY).toBe(160);
  });

  it('writes a viewport-aware transform on first arm and skips an identical frame', () => {
    const layer = { width: 800, height: 600 };
    const card = NODE_CARD_FALLBACK;
    const first = computeFollowerTransform(
      null,
      '2',
      [100, 50, 2],
      node(),
      card,
      layer,
    );
    expect(first?.write.transform).toBe('translate(291px, 125px)');
    expect(first?.write.leader).not.toBeNull();
    expect(first?.write.attachY).toBe(card.height / 2);
    expect(
      computeFollowerTransform(
        first?.baseline ?? null,
        '2',
        [100, 50, 2],
        node(),
        card,
        layer,
      ),
    ).toBeNull();
  });

  it('writes for viewport, anchor, and retarget changes and guards unmeasured anchors', () => {
    const layer = { width: 800, height: 600 };
    const card = NODE_CARD_FALLBACK;
    const first = computeFollowerTransform(
      null,
      '2',
      [0, 0, 1],
      node(),
      card,
      layer,
    );
    expect(
      computeFollowerTransform(
        first?.baseline ?? null,
        '2',
        [1, 0, 1],
        node(),
        card,
        layer,
      ),
    ).not.toBeNull();
    expect(
      computeFollowerTransform(
        first?.baseline ?? null,
        '2',
        [0, 0, 1],
        node(11),
        card,
        layer,
      ),
    ).not.toBeNull();
    expect(
      computeFollowerTransform(
        first?.baseline ?? null,
        '3',
        [0, 0, 1],
        node(),
        card,
        layer,
      ),
    ).not.toBeNull();
    expect(
      computeFollowerTransform(null, '2', [0, 0, 1], undefined, card, layer),
    ).toBeNull();
  });

  it('positions from declared frame dimensions before measurement lands', () => {
    const layer = { width: 800, height: 600 };
    const card = NODE_CARD_FALLBACK;
    const first = computeFollowerTransform(
      null,
      '2',
      [0, 0, 1],
      declaredNode(0, 0, SYSTEM_FRAME_WIDTH, SYSTEM_FRAME_HEIGHT),
      card,
      layer,
    );
    // Too close to the top to lift, so the card drops and rests on the padding.
    expect(first?.write.transform).toBe('translate(146.5px, 16px)');
    expect(first?.baseline.width).toBe(SYSTEM_FRAME_WIDTH);
    expect(first?.baseline.height).toBe(SYSTEM_FRAME_HEIGHT);
  });
});

const noopSizeObserver = () => () => undefined;

function testScheduler() {
  const frames = new Map<number, () => void>();
  let nextFrame = 1;
  return {
    frames,
    scheduler: {
      schedule: (callback: () => void) => {
        const id = nextFrame;
        nextFrame += 1;
        frames.set(id, callback);
        return id;
      },
      cancel: (id: number) => {
        frames.delete(id);
      },
    },
  };
}

describe('node follower store lifecycle', () => {
  it('arms immediately, coalesces updates, and stops after dispose', () => {
    const measureLayer = vi.fn(() => 800);
    const measureCard = vi.fn(() => 288);
    const card = cardElement();
    Object.defineProperty(card, 'offsetWidth', { get: measureCard });
    const animations = vi.spyOn(card, 'getAnimations');
    let current = state();
    Object.defineProperty(current.domNode, 'clientWidth', { get: measureLayer });
    const listeners = new Set<(next: FollowerState, previous: FollowerState) => void>();
    const { frames, scheduler } = testScheduler();
    const write = vi.fn<(payload: FollowerWrite) => void>();
    const dispose = createNodeFollower(
      {
        getState: () => current,
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      '2',
      card,
      write,
      scheduler,
      noopSizeObserver,
    );

    expect(write).toHaveBeenCalledTimes(1);
    const previous = current;
    current = { ...current, transform: [110, 50, 2] };
    for (const listener of listeners) listener(current, previous);
    for (const callback of [...frames.values()]) callback();
    frames.clear();
    expect(write).toHaveBeenCalledTimes(2);

    expect(measureCard).toHaveBeenCalledOnce();
    expect(measureLayer).toHaveBeenCalledOnce();
    expect(animations).not.toHaveBeenCalled();
    dispose();
    const beforeDisposedUpdate = current;
    current = { ...current, transform: [120, 50, 2] };
    for (const listener of listeners) listener(current, beforeDisposedUpdate);
    expect(write).toHaveBeenCalledTimes(2);
    expect(listeners.size).toBe(0);
  });

  it('re-centers a card that grows while it opens, but not once its opening animation has finished', () => {
    const attachAfterGrowth = (playState: AnimationPlayState) => {
      const size = { width: 288, height: 200 };
      const card = Object.defineProperties(
        { ...cardElement(), getAnimations: () => [{ playState }] },
        { offsetWidth: { get: () => size.width }, offsetHeight: { get: () => size.height } },
      ) as unknown as HTMLElement;
      const write = vi.fn<(payload: FollowerWrite) => void>();
      const { frames, scheduler } = testScheduler();
      let resize = () => {};
      createNodeFollower(
        { getState: () => state(), subscribe: () => () => undefined },
        '2',
        card,
        write,
        scheduler,
        (_element, run) => { resize = run; return () => undefined; },
      );
      size.height = 320;
      resize();
      for (const callback of [...frames.values()]) callback();
      return write.mock.lastCall?.[0].attachY;
    };
    expect(attachAfterGrowth('running')).toBe(160);
    // The reduced-motion fade holds its last frame, so it stays listed as finished.
    expect(attachAfterGrowth('finished')).toBe(100);
  });
});
