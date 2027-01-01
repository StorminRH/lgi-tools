import { createElement } from 'react';
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';
import { siteDetail } from '@/features/wormhole-sites/__tests__/site-fixtures';
import SitesLayout from '../layout';
import SiteDetailPage, { generateMetadata, SiteDetailContent } from './page';

const mocks = vi.hoisted(() => ({
  getPricedSiteDetail: vi.fn(),
  getSiteSearchIndex: vi.fn(),
  freshness: vi.fn(async () => ({ lastUpdatedAt: new Date('2026-10-13T12:00:00Z') })),
  selectRelatedSites: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('next/navigation', () => ({
  notFound: () => mocks.notFound(),
  unstable_rethrow: () => {},
  useRouter: () => ({ replace: vi.fn() }),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    transitionTypes,
    ...rest
  }: {
    href: string;
    children?: unknown;
    transitionTypes?: string[];
  }) => createElement('a', { href, 'data-transition': transitionTypes?.join(' '), ...rest }, children as never),
}));

vi.mock('@/features/wormhole-sites/queries', () => ({
  getPricedSiteDetail: (id: number) => mocks.getPricedSiteDetail(id),
  getSiteSearchIndex: () => mocks.getSiteSearchIndex(),
  sitePriceTypeIds: async () => [30370],
}));

vi.mock('@/features/wormhole-sites/related-sites', () => ({
  selectRelatedSites: (...args: unknown[]) => mocks.selectRelatedSites(...args),
}));

vi.mock('@/features/wormhole-sites/components/SiteCard', () => ({
  SiteCard: ({
    presentation,
    site,
  }: {
    presentation?: string;
    site: { name: string };
  }) =>
    createElement(
      'div',
      {
        'data-site-card': '',
        'data-presentation': presentation ?? 'catalogue',
      },
      site.name,
    ),
}));

vi.mock('@/features/wormhole-sites/components/RelatedSites', () => ({
  RelatedSites: () => createElement('div', { 'data-related-sites': '' }),
}));

vi.mock('@/components/composition/JsonLd', () => ({
  JsonLd: () => null,
}));

vi.mock('@/data/market-prices/cache', () => ({
  getCachedPricesFreshness: mocks.freshness,
}));

const site = siteDetail({
  id: 1,
  name: 'Forgotten Perimeter Coronation Platform',
  siteType: 'relic',
  wormholeClass: 'C1',
  blueLootIsk: 1,
});

beforeEach(() => {
  mocks.getPricedSiteDetail.mockReset();
  mocks.getSiteSearchIndex.mockReset();
  mocks.freshness.mockClear();
  mocks.selectRelatedSites.mockReset();
  mocks.notFound.mockClear();
  mocks.getPricedSiteDetail.mockResolvedValue(site);
  mocks.getSiteSearchIndex.mockResolvedValue([site]);
  mocks.selectRelatedSites.mockReturnValue([]);
});

test('site detail keeps params under Suspense then hosts the standalone card', async () => {
  const shell = SiteDetailPage({
    params: Promise.resolve({ id: '1' }),
    searchParams: Promise.resolve({}),
  });
  const shellHtml = renderToStaticMarkup(SitesLayout({ children: shell }));
  expect(shellHtml).toContain('Loading site');
  expect(mocks.getPricedSiteDetail).not.toHaveBeenCalled();

  const tree = await SiteDetailContent({
    params: Promise.resolve({ id: '1' }),
    searchParams: Promise.resolve({}),
  });
  const html = renderToStaticMarkup(SitesLayout({ children: tree }));

  expect(html).toContain('data-presentation="standalone"');
  expect(html).toContain('Forgotten Perimeter Coronation Platform');
  expect(html).toContain('data-related-sites');
  expect(mocks.getPricedSiteDetail).toHaveBeenCalledWith(1);
});

test('the ready guide and related sites do not wait on the price strip or back link', async () => {
  mocks.freshness.mockReturnValueOnce(new Promise(() => {}));
  const tree = await SiteDetailContent({
    params: Promise.resolve({ id: '1' }),
    searchParams: new Promise(() => {}),
  });
  const html = renderToStaticMarkup(tree);
  expect(html).toContain('Last price update');
  expect(html).toContain('href="/sites"');
  expect(html).toContain('data-presentation="standalone"');
  expect(html).toContain('data-related-sites');
  await Promise.resolve();
  expect(mocks.freshness).toHaveBeenCalledExactlyOnceWith([30370]);
});

test('a failed timestamp degrades to an undated price strip without losing the guide', async () => {
  const error = new Error('market read failed');
  mocks.freshness.mockRejectedValueOnce(error);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const stream = await renderToReadableStream(await SiteDetailContent({
      params: Promise.resolve({ id: '1' }), searchParams: Promise.resolve({}),
    }));
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(log).toHaveBeenCalledWith('[sites] price timestamp unavailable', error);
    expect(html).toContain('Last price update');
    expect(html).toContain('data-presentation="standalone"');
    expect(html).not.toContain('Switched to client rendering');
  } finally {
    log.mockRestore();
  }
});

test('a resolved site prefetch streams the real price strip without reading the server clock', async () => {
  const tree = await SiteDetailContent({
    params: Promise.resolve({ id: '1' }),
    searchParams: Promise.resolve({ type: 'relic' }),
  });
  const clock = vi.spyOn(Date, 'now');
  try {
    const stream = await renderToReadableStream(tree);
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html).toContain('<a href="/sites?type=relic" data-transition="board-close"');
    expect(html).toContain('Last price update');
    expect(html).not.toContain('Switched to client rendering');
    expect(clock).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

test('site detail metadata leaves the share image to the per-site card and 404s a miss', async () => {
  const metadata = await generateMetadata({ params: Promise.resolve({ id: '1' }) });
  expect(metadata.title).toBe('Forgotten Perimeter Coronation Platform — C1 Relic');
  expect(metadata.alternates).toEqual({ canonical: '/sites/1' });
  expect(metadata.openGraph).toMatchObject({
    title: 'Forgotten Perimeter Coronation Platform — C1 Relic',
    url: '/sites/1',
  });
  // An own images key, even an undefined one, would mask opengraph-image.tsx.
  expect('images' in (metadata.openGraph ?? {})).toBe(false);
  expect('images' in (metadata.twitter ?? {})).toBe(false);

  mocks.getPricedSiteDetail.mockResolvedValue(null);
  await expect(generateMetadata({ params: Promise.resolve({ id: '2' }) })).rejects.toThrow('NEXT_NOT_FOUND');
  await expect(
    SiteDetailContent({ params: Promise.resolve({ id: '2' }), searchParams: Promise.resolve({}) }),
  ).rejects.toThrow('NEXT_NOT_FOUND');

  // A non-canonical id 404s even though id 1 exists.
  mocks.getPricedSiteDetail.mockResolvedValue(site);
  await expect(
    SiteDetailContent({ params: Promise.resolve({ id: '01' }), searchParams: Promise.resolve({}) }),
  ).rejects.toThrow('NEXT_NOT_FOUND');
});
