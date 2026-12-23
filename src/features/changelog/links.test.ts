import { expect, it } from 'vitest';
import { splitLinks, withoutLinks } from './links';

it('splits text around its https links', () => {
  expect(splitLinks('')).toEqual([]);
  expect(splitLinks('No links (or [notes]) here.')).toEqual([{ text: 'No links (or [notes]) here.' }]);
  expect(splitLinks('[First](https://a.example/x) then [second](https://b.example).')).toEqual([
    { text: 'First', href: 'https://a.example/x' },
    { text: ' then ' },
    { text: 'second', href: 'https://b.example' },
    { text: '.' },
  ]);
});

it('leaves a link to anything but https as text', () => {
  const text = '[a](javascript:alert(1)) [b](http://a.example) [c](/atlas)';
  expect(splitLinks(text)).toEqual([{ text }]);
});

it('reduces links to their labels', () => {
  expect(withoutLinks('See [the post](https://a.example/x) today.')).toBe('See the post today.');
});
