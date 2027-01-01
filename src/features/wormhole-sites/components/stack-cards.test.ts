import { afterEach, expect, test, vi } from 'vitest';
import { stackCards } from './stack-cards';

afterEach(() => vi.unstubAllGlobals());

test('cards stay in DOM order through resize and reorder, without replacing the two columns', () => {
  const columns = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('HTMLSlotElement', { prototype: { assign: vi.fn() } });
  vi.stubGlobal('matchMedia', () => columns);
  const slots: Array<{ assign: ReturnType<typeof vi.fn> }> = [];
  vi.stubGlobal('document', { createElement: () => ({ assign: vi.fn(), setAttribute: vi.fn() }) });
  const root = {
    get firstChild() { return slots[0]; },
    append: (slot: typeof slots[number]) => slots.push(slot),
    querySelectorAll: () => slots,
  };
  const grid = { shadowRoot: root, children: ['a', 'b', 'c'], dataset: {} };
  const start = () => stackCards(grid as unknown as HTMLElement);
  const stop = start();
  expect(slots[0]!.assign).toHaveBeenLastCalledWith('a', 'b', 'c');
  expect(slots[1]!.assign).toHaveBeenLastCalledWith();

  columns.matches = true;
  columns.dispatchEvent(new Event('change'));
  expect(slots[0]!.assign).toHaveBeenLastCalledWith('a', 'c');
  expect(slots[1]!.assign).toHaveBeenLastCalledWith('b');
  stop();
  grid.children.reverse();
  const finish = start();
  expect(slots).toHaveLength(2);
  expect(slots[0]!.assign).toHaveBeenLastCalledWith('c', 'a');
  finish();
  columns.dispatchEvent(new Event('change'));
  expect(slots[0]!.assign).toHaveBeenCalledTimes(3);
});
