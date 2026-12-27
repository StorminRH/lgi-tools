import { afterEach, expect, test, vi } from 'vitest';
import { stackCards } from './stack-cards';

afterEach(() => vi.unstubAllGlobals());

test('cards are sized in rows on arrival and as they resize, and a hidden card keeps its size', () => {
  let resize: (cards: unknown[]) => void = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: (entries: { target: unknown }[]) => void) {
      resize = cards => callback(cards.map(target => ({ target })));
    }
    observe() {}
    disconnect = disconnect;
  });
  const card = (offsetHeight: number) => ({ offsetHeight, style: { setProperty: vi.fn() } });
  const [closed, opening] = [card(148), card(147)];
  const grid = { children: [closed, opening], dataset: {} as DOMStringMap };

  const stop = stackCards(grid as unknown as HTMLElement);
  expect(grid.dataset.stacked).toBe('');
  expect(closed.style.setProperty).toHaveBeenCalledExactlyOnceWith('--card-rows', '81');
  expect(opening.style.setProperty).toHaveBeenLastCalledWith('--card-rows', '81');

  opening.offsetHeight = 563;
  resize([opening]);
  expect(opening.style.setProperty).toHaveBeenLastCalledWith('--card-rows', '289');
  opening.offsetHeight = 0;
  resize([opening]);
  expect(opening.style.setProperty).toHaveBeenCalledTimes(2);
  expect(closed.style.setProperty).toHaveBeenCalledOnce();

  stop();
  expect(disconnect).toHaveBeenCalledOnce();
});
