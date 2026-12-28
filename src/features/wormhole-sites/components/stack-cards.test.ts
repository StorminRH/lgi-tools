import { afterEach, expect, test, vi } from 'vitest';
import { stackCards } from './stack-cards';

afterEach(() => vi.unstubAllGlobals());

test('cards are sized in rows on arrival and as they resize, and a hidden card keeps its size', () => {
  const columns = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => columns);
  let resize: (target: unknown, blockSize: number) => void = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: (entries: unknown[]) => void) {
      resize = (target, blockSize) => callback([{ target, borderBoxSize: [{ blockSize }] }]);
    }
    observe() {}
    disconnect = disconnect;
  });
  const reads = vi.fn();
  const card = (height: number) => {
    const setProperty = vi.fn();
    return {
      get offsetHeight() { reads(); return height; },
      style: { setProperty, getPropertyValue: () => setProperty.mock.lastCall?.[1] },
    };
  };
  const [closed, opening] = [card(148), card(147)];
  const grid = { children: [closed, opening], dataset: {} as DOMStringMap };

  const stop = stackCards(grid as unknown as HTMLElement);
  expect(reads).not.toHaveBeenCalled();
  columns.matches = true;
  columns.dispatchEvent(new Event('change'));
  expect(grid.dataset.stacked).toBe('');
  expect(reads).toHaveBeenCalledTimes(2);
  expect(reads.mock.invocationCallOrder[1]).toBeLessThan(closed.style.setProperty.mock.invocationCallOrder[0]!);
  expect(closed.style.setProperty).toHaveBeenCalledExactlyOnceWith('--card-rows', '81');
  expect(opening.style.setProperty).toHaveBeenLastCalledWith('--card-rows', '81');

  resize(opening, 147);
  resize(opening, 563);
  expect(opening.style.setProperty).toHaveBeenLastCalledWith('--card-rows', '289');
  resize(opening, 0);
  expect(opening.style.setProperty).toHaveBeenCalledTimes(2);
  expect(closed.style.setProperty).toHaveBeenCalledOnce();

  columns.matches = false;
  columns.dispatchEvent(new Event('change'));
  expect(grid.dataset.stacked).toBeUndefined();
  expect(disconnect).toHaveBeenCalledTimes(2);
  stop();
  columns.matches = true;
  columns.dispatchEvent(new Event('change'));
  expect(reads).toHaveBeenCalledTimes(2);
});
