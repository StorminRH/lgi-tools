import { expect, test } from 'vitest';
import { finishedOpening } from './finished-opening';

test('only the fade of the card’s own content, on an open card, ends its opening', () => {
  const content = {} as Element;
  const wave = {} as Element;
  const open = { open: true, lastElementChild: content };
  expect(finishedOpening(open, { propertyName: 'opacity', target: content })).toBe(true);
  expect(finishedOpening(open, { propertyName: 'border-color', target: content })).toBe(false);
  expect(finishedOpening(open, { propertyName: 'opacity', target: wave })).toBe(false);
  expect(finishedOpening({ ...open, open: false }, { propertyName: 'opacity', target: content })).toBe(false);
  expect(finishedOpening(null, { propertyName: 'opacity', target: content })).toBe(false);
});
