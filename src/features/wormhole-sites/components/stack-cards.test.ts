import { afterEach, expect, test, vi } from 'vitest';
import { stackCards } from './stack-cards';

afterEach(() => vi.unstubAllGlobals());

test('only two-column grids observe card sizes and hidden cards retain their spans', () => {
  const columns = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => columns);
  const observe = vi.fn();
  const disconnect = vi.fn();
  let resize: (target: unknown, blockSize: number) => void = () => {};
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: (entries: unknown[]) => void) {
      resize = (target, blockSize) => callback([{ target, borderBoxSize: [{ blockSize }] }]);
    }
    observe = observe;
    disconnect = disconnect;
  });
  const setProperty = vi.fn();
  const card = { style: { setProperty, getPropertyValue: () => setProperty.mock.lastCall?.[1] } };
  const grid = { children: [card], dataset: {} as DOMStringMap };
  const stop = stackCards(grid as unknown as HTMLElement);
  expect(observe).not.toHaveBeenCalled();

  columns.matches = true;
  columns.dispatchEvent(new Event('change'));
  expect(observe).toHaveBeenCalledExactlyOnceWith(card, { box: 'border-box' });
  resize(card, 148);
  expect(grid.dataset.stacked).toBe('');
  expect(setProperty).toHaveBeenCalledExactlyOnceWith('--card-rows', '81');
  resize(card, 147);
  resize(card, 563);
  expect(setProperty).toHaveBeenLastCalledWith('--card-rows', '289');
  resize(card, 0);
  expect(setProperty).toHaveBeenCalledTimes(2);

  columns.matches = false;
  columns.dispatchEvent(new Event('change'));
  expect(grid.dataset.stacked).toBeUndefined();
  expect(disconnect).toHaveBeenCalledTimes(2);
  stop();
  columns.matches = true;
  columns.dispatchEvent(new Event('change'));
  expect(observe).toHaveBeenCalledOnce();
});
