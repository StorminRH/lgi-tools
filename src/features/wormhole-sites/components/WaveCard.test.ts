import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { withHostNumberLocale } from '@/lib/__tests__/host-locale';
import { siteNpc, siteWave } from '../__tests__/site-fixtures';
import { SiteShipClasses } from './SiteShipClasses';
import { WaveCard } from './WaveCard';

test('wave DPS groups in en-US under any host locale, like the site card header', () => {
  const markup = withHostNumberLocale('de-DE', () =>
    renderToStaticMarkup(
      createElement(WaveCard, { wave: siteWave({ waveLabel: 'Wave 2', dpsTotal: 1500 }) }),
    ),
  );
  expect(markup).toContain('Wave 2');
  expect(markup).toContain('1,500 DPS');
});

test('summary names trigger and tackle without counts, expanded rows show group DPS and orbit', () => {
  const wave = siteWave({
    npcs: [
      siteNpc({ triggerLabel: '1st Death Trigger', quantity: 3, dps: 12, distance: 6500 }),
      siteNpc({ id: 2, sleeperName: 'Keeper', scram: 1, quantity: 5, dps: 10 }),
    ],
  });
  const markup = renderToStaticMarkup(createElement(WaveCard, { wave, guide: true }));
  const summary = markup.split('</summary>')[0];
  expect(summary).toContain('Trigger:</span>Test Sleeper (first kill)');
  expect(summary).toContain('Scram:</span>Keeper');
  expect(summary).not.toContain('×');
  expect(summary).toContain('/icons/ccp/ewar-scram.png');
  expect(markup.split('data-npc-group')[1]).toMatch(/data-effects="true"><\/span>/);
  expect(markup).toContain('6.5 km');
  expect(markup).toContain('50 DPS');
  expect(markup).toContain('36 DPS');
});

test('defenders omit wave progression and highlight special attack triggers only when supplied', () => {
  const wave = siteWave({ npcs: [siteNpc({ scram: 1 })] });
  const markup = renderToStaticMarkup(createElement(WaveCard, { wave, defenders: true, final: true }));
  expect(markup).toContain('Defenders');
  expect(markup).not.toContain('Final wave');
  expect(markup).not.toContain('Unconfirmed');
  const trigger = siteWave({ npcs: [siteNpc({ triggerLabel: 'Attack Trigger' })] });
  expect(renderToStaticMarkup(createElement(WaveCard, { wave: trigger }))).toContain('Test Sleeper (on attack)');
  expect(renderToStaticMarkup(createElement(WaveCard, { wave, final: true }))).toContain('Final wave');
  expect(renderToStaticMarkup(createElement(WaveCard, { wave }))).toContain('Unconfirmed');
});

test('a ship class is named once: by its text where there is some, by its icon alone otherwise', () => {
  const wave = siteWave({ npcs: [siteNpc({ sleeperClassCode: 'C' })] });
  for (const labels of [false, true]) {
    const summary = renderToStaticMarkup(createElement(SiteShipClasses, { site: { waves: [wave] }, labels }));
    expect(summary.match(/Cruiser/g)).toHaveLength(1);
    expect(summary).toMatch(/<svg aria-hidden="true"/);
  }
  const row = renderToStaticMarkup(createElement(WaveCard, { wave, open: true })).split('data-npc-group')[1];
  expect(row).toContain('role="img" aria-label="Cruiser"');
  expect(row).toContain('EWAR unknown');
});
