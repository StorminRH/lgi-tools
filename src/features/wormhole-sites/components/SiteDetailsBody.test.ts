import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { siteDetail, siteResource, siteWave } from '../__tests__/site-fixtures';
import { SiteDetailsBody } from './SiteDetailsBody';

vi.mock('./SiteResourcesLive', () => ({
  SiteResourcesLive: ({ footerLabel }: { footerLabel?: string }) =>
    createElement('div', { 'data-resources': footerLabel ?? '' }),
}));

const waves = [siteWave(), siteWave({ id: 2, waveNumber: 2, waveLabel: 'Wave 2', dpsTotal: 90 })];
const gas = siteDetail({
  siteType: 'gas',
  blueLootIsk: 43_000_000,
  waves,
  resources: [siteResource({ resourceKind: 'gas', units: 1, totalIsk: 5 })],
});

const render = (props: ComponentProps<typeof SiteDetailsBody>) =>
  renderToStaticMarkup(createElement(SiteDetailsBody, props));
const openWaves = (html: string) => html.match(/<details[^>]*\sopen=""/g)?.length ?? 0;

test('the guide opens every wave and prices blue loot apart from the resources', () => {
  const html = render({ site: gas, guide: true });
  expect(openWaves(html)).toBe(2);
  expect(html).toContain('Site security');
  expect(html).toContain('Collapse all');
  expect(html).toContain('Gas clouds');
  expect(html).toContain('Defender blue loot');

  const combat = render({ site: siteDetail({ waves: waves.slice(0, 1) }), guide: true });
  expect(combat).toContain('Waves');
  expect(combat).not.toContain('Collapse all');
  expect(combat).not.toContain('Defender blue loot');
});

test('a card starts with its waves closed and leaves the guide sections out', () => {
  const card = render({ site: gas });
  expect(openWaves(card)).toBe(0);
  expect(card).toContain('data-resources=""');
  expect(card).not.toContain('Defender blue loot');

  const table = render({ site: gas, expanded: true, table: true });
  expect(openWaves(table)).toBe(2);
  expect(table).toContain('data-resources="Total gas value"');
});

test('a container site totals its containers, since its header shows blue loot', () => {
  const relic = siteDetail({ siteType: 'relic', waves, resources: [siteResource({ units: 1, totalIsk: 5 })] });
  for (const props of [{}, { guide: true }, { expanded: true }]) {
    expect(render({ site: relic, ...props })).toContain('data-resources="Total container value"');
  }
});

test('a site without waves says so', () => {
  expect(render({ site: siteDetail() })).toContain('No waves recorded');
});

test('every view of a gas site says when its Sleepers arrive, and no other site does', () => {
  const arrival = '~20 min after warp-in';
  for (const props of [{}, { guide: true }, { expanded: true }, { expanded: true, table: true }]) {
    expect(render({ site: gas, ...props })).toContain(arrival);
  }
  expect(render({ site: siteDetail({ ...gas, siteType: 'ore' }) })).not.toContain(arrival);
  expect(render({ site: siteDetail({ waves }) })).not.toContain(arrival);
});
