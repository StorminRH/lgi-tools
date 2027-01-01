import { expect, test } from 'vitest';
import { siteDetail, siteNpc, siteResource, siteWave } from './__tests__/site-fixtures';
import { siteDetailSchema } from './api-contract';
import { siteForDisplay } from './site-presentation';

test('the page drops unused fields without changing API records, effective prices or combat details', () => {
  const full = siteDetail({
    waves: [siteWave({ npcs: [siteNpc({ groupDps: 52, distance: 1234, neutGjPerSecond: 4 })] })],
    resources: [siteResource({ totalIsk: 2, liveIsk: 3 })],
  });
  const page = siteForDisplay(full);
  expect(page).not.toHaveProperty('iskPerEhp');
  const npc = page.waves[0]!.npcs[0]!;
  for (const key of ['orderInWave', 'sig', 'speed', 'velocity', 'alpha', 'ehp']) expect(npc).not.toHaveProperty(key);
  expect(npc).toMatchObject({ groupDps: 52, distance: 1234, neutGjPerSecond: 4 });
  const resource = page.resources[0]!;
  for (const key of ['orderInSite', 'iskPerM3', 'totalIsk', 'liveIsk']) expect(resource).not.toHaveProperty(key);
  expect(resource.effectiveIsk).toBe(3);
  expect(siteDetailSchema.parse(full)).toEqual(full);
});
