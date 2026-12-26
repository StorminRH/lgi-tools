import { expect, test } from 'vitest';
import { withVisit } from './recent-sites';

test('a visit goes first, moves up when repeated and pushes out the sixth site', () => {
  expect(withVisit([], 21)).toEqual([21]);
  expect(withVisit([1, 2, 3], 2)).toEqual([2, 1, 3]);
  expect(withVisit([1, 2, 3], 1)).toEqual([1, 2, 3]);
  expect(withVisit([1, 2, 3, 4, 5], 6)).toEqual([6, 1, 2, 3, 4]);
});
