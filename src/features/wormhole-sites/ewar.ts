import { optionalNpc } from './wave-damage';
import type { Npc, SiteDetail, Wave } from './types';

/** An EWAR effect a sleeper can field, keyed as its pill is. */
export type EwarKey = 'web' | 'scram' | 'neut' | 'rr';

/** One count per EWAR effect. Null means nothing was recorded for it. */
type EwarCounts = Record<EwarKey, number | null>;

/** The order EWAR pills are shown in. */
export const EWAR_ORDER: readonly EwarKey[] = ['scram', 'web', 'neut', 'rr'];

/**
 * An NPC row's EWAR, keyed as the pills are. The row keeps mergeNpc's
 * convention: scram is the raw count, web is 0 or 1, neut is negative.
 */
function npcEwar(npc: Npc): EwarCounts {
  return { web: npc.web, scram: npc.scram, neut: npc.neut, rr: npc.rrep };
}

/** A wave's EWAR fields, keyed as the pills are. */
function waveEwarCounts(wave: Wave): EwarCounts {
  return { web: wave.ewWeb, scram: wave.ewScram, neut: wave.ewNeut, rr: wave.ewRrep };
}

/** Sums each EWAR count across items. A null count adds nothing. */
function sumEwar<T>(items: readonly T[], countsOf: (item: T) => EwarCounts): Record<EwarKey, number> {
  const totals: Record<EwarKey, number> = { web: 0, scram: 0, neut: 0, rr: 0 };
  for (const item of items) {
    const counts = countsOf(item);
    for (const key of EWAR_ORDER) totals[key] += counts[key] ?? 0;
  }
  return totals;
}

/** A zero total (-0 included) means nothing fields the effect: a wave stores null. */
function zeroToNull(total: number): number | null {
  return total || null;
}

/**
 * A wave's EWAR: the sum of each field over its NPC rows, null when no row
 * fields it. Quantity is ignored: a row's counts are added once, not once per
 * ship. Rows without combat stats (all null) add nothing.
 */
export function waveEwar(
  npcs: readonly Npc[],
): Pick<Wave, 'ewScram' | 'ewWeb' | 'ewNeut' | 'ewRrep'> {
  const totals = sumEwar(npcs, npcEwar);
  return {
    ewScram: zeroToNull(totals.scram),
    ewWeb: zeroToNull(totals.web),
    ewNeut: zeroToNull(totals.neut),
    ewRrep: zeroToNull(totals.rr),
  };
}

/** A site's EWAR summed across its waves, a null wave field counting as 0. */
export function siteEwarTotals(site: Pick<SiteDetail, 'waves'>): Record<EwarKey, number> {
  return sumEwar(site.waves, waveEwarCounts);
}

function fields(npc: Npc, key: EwarKey): boolean {
  return Boolean(npcEwar(npc)[key] || (key === 'neut' && npc.neutGjPerSecond));
}

export function effectSources(npcs: Npc[]) {
  return EWAR_ORDER.flatMap((key) => {
    const sources = npcs.filter((npc) => fields(npc, key));
    return sources.length ? [{ key, sources }] : [];
  });
}

function drain(npcs: Npc[]): number {
  return npcs.reduce((total, npc) => total + (npc.neutGjPerSecond ?? 0) * npc.quantity, 0);
}

function rate(value: number): string {
  return value ? '−' + value.toLocaleString('en-US') : '0';
}

/** Upper bound assuming every ship in range. Missing cycle data must not become zero GJ/s. */
export function drainLabel(sources: Npc[], individual: boolean, peakWaves?: Wave[]): string | null {
  if (sources.some((npc) => npc.neutGjPerSecond == null)) return null;
  if (peakWaves?.length) {
    const peak = Math.max(...peakWaves.map((wave) => drain(wave.npcs)));
    return rate(peak) + ' GJ/s peak';
  }
  const high = drain(sources);
  const low = individual ? high : drain(sources.filter((npc) => !optionalNpc(npc)));
  return (high === low ? rate(high) : rate(low) + ' to ' + rate(high)) + ' GJ/s';
}
