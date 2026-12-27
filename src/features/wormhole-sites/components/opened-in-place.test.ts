import { afterEach, expect, test, vi } from 'vitest';
import { openedInPlace } from './opened-in-place';

afterEach(() => vi.unstubAllGlobals());

/** A 200px card, showing one more of `heights` each frame, with `onFrame` run before each. */
function card(heights: number[], onFrame: (frame: number, details: { open: boolean; isConnected: boolean }) => void = () => {}) {
  const content = { scrollHeight: 200, clientHeight: 0 };
  const details = { open: true, isConnected: true, lastElementChild: content };
  let frame = 0;
  vi.stubGlobal('requestAnimationFrame', (next: () => void) => queueMicrotask(() => {
    content.clientHeight = heights[Math.min(frame, heights.length - 1)]!;
    onFrame(++frame, details);
    next();
  }));
  return { details, frames: () => frame };
}
const still = () => 100;

test('a card has opened once none of its content is clipped', async () => {
  const { details, frames } = card([0, 0, 3, 120, 199.5]);
  expect(await openedInPlace(details, still)).toBe(true);
  expect(frames()).toBe(5);
});

test('a card that does not slide has opened a frame later', async () => {
  const { details, frames } = card([200]);
  expect(await openedInPlace(details, still)).toBe(true);
  expect(frames()).toBe(1);
  expect(await openedInPlace({ ...details, lastElementChild: null }, still)).toBe(true);
});

test('a card closed or removed part-way, or a page the reader scrolled, stops the wait', async () => {
  const closed = card([0, 50], (frame, details) => { details.open = frame < 3; });
  expect(await openedInPlace(closed.details, still)).toBe(false);
  expect(closed.frames()).toBe(3);
  const removed = card([0, 50], (frame, details) => { details.isConnected = frame < 3; });
  expect(await openedInPlace(removed.details, still)).toBe(false);
  expect(removed.frames()).toBe(3);
  let top = 100;
  const scrolled = card([0, 50], frame => { if (frame === 3) top = 140; });
  expect(await openedInPlace(scrolled.details, () => top)).toBe(false);
  expect(scrolled.frames()).toBe(3);
});
