import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/sites',
  useSearchParams: () => new URLSearchParams('sort=name&dir=asc'),
}));

// The view is an account preference; the test picks it the way the store would.
const prefs = vi.hoisted(() => ({ view: 'cards' as 'cards' | 'table' }));
vi.mock('@/components/PreferencesProvider', () => ({
  usePreferencesReady: () => true,
  usePreference: (def: { key: string; fallback: unknown }) => [
    def.key === 'sites.view' ? prefs.view : def.fallback,
    () => {},
  ],
}));

import { siteDetail } from '../__tests__/site-fixtures';
import { SitesFilterLayout } from './SitesFilterLayout';

function markup(view: 'cards' | 'table' = 'cards') {
  prefs.view = view;
  return renderToStaticMarkup(
    createElement(SitesFilterLayout, {
      sites: [siteDetail()],
    }),
  );
}

test('catalogue labels its search, class and type groups and sort and respects table preference', () => {
  const html = markup();
  expect(html).toContain('Wormhole Sites</h1>');
  expect(html).toContain('aria-label="Search sites"');
  expect(html).toContain('aria-label="Sort sites"');
  expect(html).toContain('aria-label="Filter by class"');
  expect(html).toContain('aria-label="Filter by site type"');
  expect(html).toContain('aria-pressed="true"');
  expect(html).toContain('aria-pressed="false"');
  expect(html).toContain('data-site-card="1"');
  expect(html).not.toContain('data-sites-row="1"');
  const table = markup('table');
  expect(table).toContain('data-sites-row="1"');
  expect(table).toContain('href="/sites?sort=name&amp;dir=desc"');
  expect(table).not.toContain('data-site-card=');
  expect(table).not.toContain('aria-label="Sort sites"');
  for (const view of [html, table]) {
    expect(view).toContain('<span role="status" aria-live="polite" aria-atomic="true" class="sr-only">1 site</span>');
  }
});
