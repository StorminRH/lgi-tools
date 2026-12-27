import { afterEach, expect, test, vi } from 'vitest';
import { openedInPlace } from './opened-in-place';

afterEach(() => vi.unstubAllGlobals());

/** A card with 200px of content, showing one more of `heights` each 16ms frame, with `onFrame` run before each. */
function card(heights: number[], onFrame: (frame: number, details: { open: boolean; isConnected: boolean }) => void = () => {}) {
  let height = 0;
  const box = (measure: () => number) => ({ getBoundingClientRect: () => ({ height: measure() }) as DOMRect });
  const details = {
    open: true,
    isConnected: true,
    lastElementChild: { ...box(() => height), firstElementChild: box(() => 200) },
  };
  let frame = 0;
  vi.stubGlobal('requestAnimationFrame', (next: (time: number) => void) => queueMicrotask(() => {
    height = heights[Math.min(frame, heights.length - 1)]!;
    onFrame(++frame, details);
    next(frame * 16);
  }));
  return { details, frames: () => frame };
}
const still = () => 100;

test('a card has opened once it is as tall as its content', async () => {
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

test('a card that never shows its full height is given up on, not watched for ever', async () => {
  const { details, frames } = card([50]);
  expect(await openedInPlace(details, still)).toBe(false);
  expect(frames()).toBeLessThan(70);
});
