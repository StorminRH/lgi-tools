import { getTypeAttributesBatch, withSdeSnapshot } from '@/data/eve-data/queries';
import type { AttrMap } from '@/data/eve-data/types';
import { composeCombatStats, missileTypeIdFor, neutralizationRate } from './math';
import type { CombatStats, EncounterStats } from './types';

export function getCombatStatsBatch(typeIds: number[]): Promise<Map<number, CombatStats>> {
  return loadStats(typeIds, composeCombatStats);
}

export function getEncounterStatsBatch(typeIds: number[]): Promise<Map<number, EncounterStats>> {
  return loadStats(typeIds, (attrs, missile) => ({
    ...composeCombatStats(attrs, missile),
    neutGjPerSecond: neutralizationRate(attrs),
  }));
}

async function loadStats<T>(
  typeIds: number[],
  compose: (attrs: AttrMap, missile: AttrMap | null) => T,
): Promise<Map<number, T>> {
  const result = new Map<number, T>();
  if (typeIds.length === 0) return result;
  const { sleeperAttrs, missileAttrs } = await withSdeSnapshot(async database => {
    const sleeperAttrs = await getTypeAttributesBatch(typeIds, database);
    const missileIds = new Set<number>();
    for (const attrs of sleeperAttrs.values()) {
      const id = missileTypeIdFor(attrs);
      if (id != null) missileIds.add(id);
    }
    const missileAttrs = await getTypeAttributesBatch([...missileIds], database);
    return { sleeperAttrs, missileAttrs };
  });

  for (const typeId of typeIds) {
    const attrs = sleeperAttrs.get(typeId);
    if (!attrs || Object.keys(attrs).length === 0) continue;
    const missileId = missileTypeIdFor(attrs);
    const missile = missileId == null ? null : (missileAttrs.get(missileId) ?? null);
    result.set(typeId, compose(attrs, missile));
  }
  return result;
}
