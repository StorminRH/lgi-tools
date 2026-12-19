import { expect, test, vi } from 'vitest';
import {
  chunk,
  dedupe,
  getOrInsertComputed,
  groupBy,
  idsKey,
  parseIdsKey,
  sameItems,
  sortedUniqueIds,
} from './array';

test('dedupe keeps the first-seen order', () => {
  expect(dedupe([1, 2, 2, 3, 1])).toEqual([1, 2, 3]);
  expect(dedupe([])).toEqual([]);
});

test('chunk slices a readonly array into size groups with a remainder, without mutating it, and rejects a size that is not a positive integer', () => {
  const ids: readonly number[] = Object.freeze([1, 2, 3, 4, 5, 6, 7]);
  const batches = chunk(ids, 3);
  expect(batches).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
  batches[0]!.push(99);
  expect(ids).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(chunk([1, 2], 10)).toEqual([[1, 2]]);
  expect(chunk([], 3)).toEqual([]);

  for (const size of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(() => chunk(ids, size)).toThrow(RangeError);
  }
  expect(() => chunk([], 0)).toThrow(RangeError);
});

test('groupBy keeps first-seen key order and input order within each group, with or without a value mapper, over any iterable', () => {
  const rows = [
    { map: 'b', id: 1 },
    { map: 'a', id: 2 },
    { map: 'b', id: 3 },
    { map: 'c', id: 4 },
    { map: 'a', id: 5 },
  ];

  const byMap = groupBy(rows, (row) => row.map);
  expect([...byMap.keys()]).toEqual(['b', 'a', 'c']);
  expect(byMap.get('b')).toEqual([{ map: 'b', id: 1 }, { map: 'b', id: 3 }]);
  expect(byMap.get('a')).toEqual([{ map: 'a', id: 2 }, { map: 'a', id: 5 }]);
  expect(byMap.get('c')).toEqual([{ map: 'c', id: 4 }]);

  const idsByMap = groupBy(rows, (row) => row.map, (row) => row.id);
  expect([...idsByMap]).toEqual([['b', [1, 3]], ['a', [2, 5]], ['c', [4]]]);

  function* numbers() {
    yield 1;
    yield 2;
    yield 3;
    yield 4;
  }
  expect([...groupBy(numbers(), (n) => n % 2 === 0)]).toEqual([[false, [1, 3]], [true, [2, 4]]]);
  expect(groupBy([], () => 'never').size).toBe(0);
});

test('getOrInsertComputed computes and stores only on a miss, returns a stored falsy value as is, and hands back the stored container', () => {
  const counts = new Map<string, number | undefined>([['zero', 0], ['unset', undefined]]);
  const compute = vi.fn((key: string) => key.length);

  expect(getOrInsertComputed(counts, 'zero', compute)).toBe(0);
  expect(getOrInsertComputed(counts, 'unset', compute)).toBeUndefined();
  expect(compute).not.toHaveBeenCalled();

  expect(getOrInsertComputed(counts, 'three', compute)).toBe(5);
  expect(counts.get('three')).toBe(5);
  expect(getOrInsertComputed(counts, 'three', () => -1)).toBe(5);

  const labels = new Map<number, string>([[1, '']]);
  expect(getOrInsertComputed(labels, 1, () => 'recomputed')).toBe('');
  expect(labels.get(1)).toBe('');

  const buckets = new Map<string, number[]>();
  getOrInsertComputed(buckets, 'a', () => []).push(1);
  getOrInsertComputed(buckets, 'a', () => []).push(2);
  expect(buckets.get('a')).toEqual([1, 2]);
});

test('sorted id sets sort distinct ids numerically, key any iterable stably, and read a key back without the [0] trap', () => {
  expect(sortedUniqueIds([10, 9, 10])).toEqual([9, 10]);
  expect(sortedUniqueIds(new Set([100, 20, 3]))).toEqual([3, 20, 100]);
  expect(sortedUniqueIds([])).toEqual([]);

  expect(idsKey([3, 1, 2, 1])).toBe('1,2,3');
  expect(idsKey(new Map([[100, 'a'], [20, 'b']]).keys())).toBe('20,100');
  expect(idsKey([])).toBe('');

  expect(parseIdsKey('')).toEqual([]);
  expect(parseIdsKey('7,3')).toEqual([7, 3]);
  expect(parseIdsKey(idsKey([100, 20, 100, 3]))).toEqual([3, 20, 100]);
});

test('sameItems compares element by element in order, with === by default or a custom comparator', () => {
  const stack: readonly string[] = ['intel', 'summary'];
  expect(sameItems(stack, ['intel', 'summary'])).toBe(true);
  expect(sameItems(stack, ['summary', 'intel'])).toBe(false);
  expect(sameItems(stack, ['intel'])).toBe(false);
  expect(sameItems(stack, ['intel', 'summary', 'intel'])).toBe(false);
  expect(sameItems([], [])).toBe(true);

  expect(sameItems([0, 1], [-0, 1])).toBe(true);
  expect(sameItems([NaN], [NaN])).toBe(false);
  expect(sameItems([undefined], [])).toBe(false);

  const byId = (a: { id: number; name: string }, b: { id: number; name: string }) => a.id === b.id;
  const left = [{ id: 1, name: 'Ava' }, { id: 2, name: 'Bo' }];
  expect(sameItems(left, [{ id: 1, name: 'renamed' }, { id: 2, name: 'Bo' }], byId)).toBe(true);
  expect(sameItems(left, [{ id: 2, name: 'Bo' }, { id: 1, name: 'Ava' }], byId)).toBe(false);
  expect(sameItems(left, [{ id: 1, name: 'Ava' }], () => true)).toBe(false);
});
