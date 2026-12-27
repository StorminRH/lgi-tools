import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { Collapsible, CollapsibleChevron, CollapsibleFold } from './collapsible';

function render(chevron?: boolean): string {
  return renderToStaticMarkup(
    Collapsible({ header: 'Price cron', chevron, children: createElement('p', null, 'Details') }),
  );
}

test('draws the turning chevron at the end of the summary only when asked, hidden from screen readers', () => {
  expect(render(true)).toMatch(
    /<summary [^>]*>Price cron<span [^>]*><span data-chevron="true" aria-hidden="true" [^>]*>▾<\/span><\/span><\/summary>/,
  );

  const plain = render();
  expect(plain).not.toContain('data-chevron');
  expect(plain).toMatch(/<summary [^>]*>Price cron<\/summary>/);
});

test('lets a custom header place its own chevron or mark, still hidden from screen readers', () => {
  const html = renderToStaticMarkup(
    Collapsible({
      header: createElement('span', null, 'Layout dials', CollapsibleChevron({ className: 'ml-auto' })),
      children: createElement('p', null, 'Details'),
    }),
  );
  expect(html).toMatch(
    /<summary [^>]*><span>Layout dials<span data-chevron="true" aria-hidden="true" [^>]*>▾<\/span><\/span><\/summary>/,
  );

  const icon = renderToStaticMarkup(CollapsibleChevron({ children: createElement('svg') }));
  expect(icon).toMatch(/^<span data-chevron="true" aria-hidden="true" [^>]*><svg><\/svg><\/span>$/);
});

test('reports only its own toggle, not one from a disclosure inside it', () => {
  const onOpenChange = vi.fn();
  const { onToggle } = Collapsible({ header: 'Site', onOpenChange, children: null }).props;
  const details = { open: true };
  onToggle({ target: { open: false }, currentTarget: details });
  expect(onOpenChange).not.toHaveBeenCalled();
  onToggle({ target: details, currentTarget: details });
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(true);
});

test('slides only when asked, and a folding header part keeps its spacing inside the span that shrinks', () => {
  expect(render()).not.toContain('data-slide');
  expect(renderToStaticMarkup(Collapsible({ header: 'Site', slide: true, children: null }))).toContain('data-slide="true"');
  const part = CollapsibleFold({ className: 'text-muted', children: createElement('b', { className: 'pt-1.5' }, 'Final wave') });
  expect(renderToStaticMarkup(part)).toBe(
    '<span data-fold="true" class="text-muted"><span><b class="pt-1.5">Final wave</b></span></span>',
  );
});
