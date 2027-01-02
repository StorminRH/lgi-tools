import { expect, test } from 'vitest';
import { siteDetail, siteResource, siteWave } from '../__tests__/site-fixtures';
import { deriveSiteCardHeaderView } from './site-card-header-view';
import { CLASS_TONE } from './wormhole-styles';

test('deriveSiteCardHeaderView uses a DPS/EHP sub-line and shows the ISK unit for a combat site', () => {
  const view = deriveSiteCardHeaderView(
    siteDetail({
      siteType: 'combat',
      blueLootIsk: 12_000_000,
      waves: [
        siteWave({ dpsTotal: 300, ehpTotal: 40_000 }),
        siteWave({ dpsTotal: 500, ehpTotal: 60_000 }),
      ],
    }),
  );
  expect(view).toMatchObject({ peak: 500, ehp: 100 });
  expect(view.isWaveDriven).toBe(true);
  expect(view.waveValue).toBe('12.0M ISK');
});

test('deriveSiteCardHeaderView shows a sub-million blue-loot value in thousands, as the sites table does', () => {
  const view = deriveSiteCardHeaderView(siteDetail({ siteType: 'relic', blueLootIsk: 950_000 }));
  expect(view.waveValue).toBe('950K ISK');
});

test('deriveSiteCardHeaderView totals resource volume for a non-combat site and hides the ISK unit when unpriced', () => {
  const site = siteDetail({
    siteType: 'ore', wormholeClass: null, blueLootIsk: null,
    resources: [siteResource({ units: 3, volumeM3: 600 }), siteResource({ units: 4, volumeM3: 800 }),
      siteResource({ units: 0, volumeM3: 200 })],
  });
  const view = deriveSiteCardHeaderView(site);
  expect(deriveSiteCardHeaderView(site)).toBe(view);
  expect(view.volume).toBe(1400);
  expect(view.isWaveDriven).toBe(false);
  expect(view.waveValue).toBe('—');
});

test('deriveSiteCardHeaderView resolves the class pill from the class, a class-less gas site’s spawn range, or none', () => {
  const combat = deriveSiteCardHeaderView(siteDetail({ siteType: 'combat', wormholeClass: 'C5' }));
  expect(combat.classPill).toEqual({ tone: 'red', label: 'C5' });
  expect(combat.type).toBe('Combat');

  const gas = deriveSiteCardHeaderView(
    siteDetail({ siteType: 'gas', wormholeClass: null, name: 'Barren Perimeter Reservoir' }),
  );
  // Toned by its lowest class.
  expect(gas.classPill).toEqual({ tone: CLASS_TONE.C1, label: 'C1–C6' });

  expect(deriveSiteCardHeaderView(siteDetail({ siteType: 'ore', wormholeClass: null })).classPill).toBeNull();
});
