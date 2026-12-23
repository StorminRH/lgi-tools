import { renderToReadableStream } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';
import { siteDetail, siteNpc, siteResource, siteWave } from '@/features/wormhole-sites/__tests__/site-fixtures';
import SiteConceptPage, { generateStaticParams, metadata } from './page';

const mocks = vi.hoisted(() => ({ search: '' }));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  usePathname: () => '/preview/sites/cards',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

const stronghold = siteDetail({
  id: 7,
  name: 'Core Stronghold',
  signatureLabel: 'Cosmic Anomaly',
  blueLootIsk: 200_000_000,
  iskPerEhp: 100,
  waves: [
    siteWave({
      id: 1,
      dpsTotal: 700,
      alphaTotal: 3000,
      ehpTotal: 90_000,
      npcs: [
        siteNpc({ id: 1, quantity: 4, sleeperName: 'Emergent Sentinel', triggerLabel: 'Trigger', scram: 1, web: 1, dps: 50, alpha: 250, ehp: 10_000 }),
        siteNpc({ id: 2, quantity: 1, sleeperName: 'Sleepless Keeper', triggerLabel: 'Opt', neut: 12, dps: 500, alpha: 2000, ehp: 50_000 }),
      ],
    }),
    siteWave({
      id: 2,
      waveNumber: 2,
      waveLabel: 'Wave 2',
      dpsTotal: 900,
      alphaTotal: 4000,
      ehpTotal: 120_000,
      npcs: [siteNpc({ id: 3, quantity: 3, sleeperName: 'Awakened Warden', neut: 5, dps: 300, alpha: 1300, ehp: 40_000 })],
    }),
  ],
});

const reservoir = siteDetail({
  id: 8,
  name: 'Vital Core Reservoir',
  siteType: 'gas',
  wormholeClass: null,
  resourceValueIsk: 900_000_000,
  resources: [siteResource({ resourceKind: 'gas', resourceName: 'Fullerite-C540', typeId: 30378, units: 6000, totalIsk: 900_000_000 })],
});

vi.mock('@/features/wormhole-sites/queries', () => ({
  listPricedSiteDetails: async () => [stronghold, reservoir],
}));

async function renderConcept(concept: string): Promise<string> {
  const stream = await renderToReadableStream(SiteConceptPage({ params: Promise.resolve({ concept }) }));
  await stream.allReady;
  return (await new Response(stream).text()).replaceAll('<!-- -->', '');
}

beforeEach(() => {
  mocks.search = '';
});

test('the four concepts are prebuilt and kept out of search engines', () => {
  expect(generateStaticParams().map(({ concept }) => concept)).toEqual(['board', 'cards', 'profile', 'matrix']);
  expect(metadata.robots).toEqual({ index: false });
});

test.each(['board', 'cards', 'profile', 'matrix'])('the %s concept lists the catalogue', async (concept) => {
  const html = await renderConcept(concept);
  expect(html).not.toContain('Switched to client rendering');
  expect(html).toContain('Core Stronghold');
});

test('optional ships stay out of a wave total and its tackle', async () => {
  const html = await renderConcept('board');
  // Wave 1 is 700 DPS with the optional Keeper, 200 without it.
  expect(html).toContain('>200 DPS<');
  expect(html).toContain('SCRAM ×4');
  expect(html).toContain('Wave 1 rises to 700 DPS if you wake the optional ships.');
  expect(html).toContain('▼ Emergent Sentinel');
});

test.each(['cards', 'profile', 'matrix'])('a linked site opens its guide in the %s concept', async (concept) => {
  mocks.search = 'site=7';
  const html = await renderConcept(concept);
  expect(html).toContain('On this page');
  expect(html).toContain('Wave 2 hits hardest at 900 DPS, with a 4,000 alpha.');
  expect(html).toContain('Wave 2 starts from');
  expect(html).toContain('1st of 1 in C5');
});

test('a gas site guide leads with its resources', async () => {
  mocks.search = 'site=8';
  const html = await renderConcept('cards');
  expect(html).toContain('Fullerite-C540');
  expect(html).toContain('No Sleeper presence is recorded for this site.');
});
