import { afterEach, expect, test, vi } from 'vitest';
import { stackCards } from './stack-cards';

afterEach(() => vi.unstubAllGlobals());

function style() {
  const props = new Map<string, string>();
  return {
    setProperty: vi.fn((name: string, value: string) => props.set(name, value)),
    getPropertyValue: (name: string) => props.get(name),
  };
}

function layout() {
  const columns = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal('matchMedia', () => columns);
  const observe = vi.fn();
  const unobserve = vi.fn();
  const disconnect = vi.fn();
  let deliver: ResizeObserverCallback;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { deliver = callback; }
    observe = observe;
    unobserve = unobserve;
    disconnect = disconnect;
  });
  const cards = [style(), style(), style(), style()].map(style => ({ style }));
  const grid = { children: [...cards], style: style(), dataset: {} };
  const root = { querySelectorAll: () => [grid] };
  const stack = stackCards(root as unknown as HTMLElement);
  stack.sync();
  function measure(...heights: number[]) {
    const entries = heights.map((blockSize, i) => ({
      target: Object.assign(cards[i]!, { parentElement: grid }),
      borderBoxSize: [{ blockSize }],
    }));
    deliver(entries as unknown as ResizeObserverEntry[], {} as ResizeObserver);
  }
  return { ...stack, measure, grid, cards, columns, observe, unobserve, disconnect };
}

test('each column moves independently in one sorted list, with sizes reused across sorts', () => {
  const { grid, cards, measure, sync, observe, dispose, disconnect } = layout();
  expect(grid.dataset).not.toHaveProperty('stacked');
  measure(100, 120, 110, 90);
  expect(grid.dataset).toHaveProperty('stacked');
  const top = (i: number) => cards[i]!.style.getPropertyValue('--card-top');
  expect(top(2)).toBe('calc(100px + 1 * var(--card-gap))');
  expect(top(3)).toBe('calc(120px + 1 * var(--card-gap))');
  measure(300);
  expect(top(2)).toBe('calc(300px + 1 * var(--card-gap))');
  expect(cards[3]!.style.setProperty).toHaveBeenCalledOnce();
  expect(grid.style.getPropertyValue('--stack-height')).toContain('410px');
  grid.children.reverse();
  sync();
  expect(observe).toHaveBeenCalledTimes(4);
  expect(top(0)).toBe('calc(110px + 1 * var(--card-gap))');
  dispose();
  expect(disconnect).toHaveBeenCalledOnce();
});

test('filtered cards and the single-column layout stop observing sizes', () => {
  const { grid, measure, sync, columns, observe, unobserve, dispose } = layout();
  measure(100, 120, 110, 90);
  grid.children.pop();
  sync();
  expect(unobserve).toHaveBeenCalledOnce();
  columns.matches = false;
  columns.dispatchEvent(new Event('change'));
  expect(unobserve).toHaveBeenCalledTimes(4);
  columns.matches = true;
  columns.dispatchEvent(new Event('change'));
  expect(observe).toHaveBeenCalledTimes(7);
  expect(grid.dataset).not.toHaveProperty('stacked');
  measure(80, 130, 160);
  expect(grid.dataset).toHaveProperty('stacked');
  dispose();
});
