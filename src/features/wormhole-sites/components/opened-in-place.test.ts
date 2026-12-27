import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { openedInPlace } from './opened-in-place';

beforeEach(() => vi.stubGlobal('requestAnimationFrame', (next: () => void) => queueMicrotask(next)));
afterEach(() => vi.unstubAllGlobals());

function card(slides: Promise<unknown>[] = [], state = { open: true, isConnected: true }) {
  const content = { getAnimations: () => slides.map(finished => ({ finished })) };
  return { ...state, lastElementChild: content as unknown as Element };
}
const still = () => 100;

test('a card has opened once its own slide ends, or a frame later where nothing slides', async () => {
  let end = () => {};
  const slide = new Promise<void>(resolve => { end = resolve; });
  const settled = vi.fn();
  const waiting = openedInPlace(card([slide]), still).then(settled);
  await new Promise(resolve => setTimeout(resolve));
  expect(settled).not.toHaveBeenCalled();
  end();
  await waiting;
  expect(settled).toHaveBeenCalledWith(true);
  expect(await openedInPlace(card(), still)).toBe(true);
});

test('a card closed or removed part-way, or a page the reader scrolled, does not count', async () => {
  const cancelled = Promise.reject(new DOMException('', 'AbortError'));
  expect(await openedInPlace(card([cancelled]), still)).toBe(false);
  expect(await openedInPlace(card([], { open: false, isConnected: true }), still)).toBe(false);
  expect(await openedInPlace(card([], { open: true, isConnected: false }), still)).toBe(false);
  let top = 100;
  expect(await openedInPlace(card(), () => (top += 40))).toBe(false);
});
