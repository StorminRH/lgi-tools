import { formatQuantity } from '@/lib/format/number';
import type { Npc as ApiNpc } from './api-contract';
import type { Npc, Wave } from './types';

export function optionalNpc(npc: Npc): boolean {
  return npc.triggerLabel?.startsWith('Opt') ?? false;
}

function sumDamage(npcs: Npc[]): number {
  return npcs.reduce((total, npc) => total + (npc.groupDps ?? 0), 0);
}

// Rank fractional remainders without changing the encounter's group order.
function roundUp(groups: Npc[], target: number): Npc[] {
  const ranked = groups.map((npc) => {
    const raw = npc.groupDps ?? 0;
    return { npc, fraction: raw - Math.floor(raw) };
  });
  const floor = groups.reduce((sum, npc) => sum + Math.floor(npc.groupDps ?? 0), 0);
  ranked.sort((a, b) => b.fraction - a.fraction);
  return ranked.slice(0, target - floor).map(({ npc }) => npc);
}

/** Round raw quantity-weighted DPS once. Preserve both ends of the optional spawn range. */
export function withGroupDps(npcs: ApiNpc[], total: number): ApiNpc[] {
  const core = npcs.filter((npc) => !optionalNpc(npc));
  const lower = Math.round(sumDamage(core));
  const up = new Set([...roundUp(core, lower), ...roundUp(npcs.filter(optionalNpc), total - lower)]);
  return npcs.map((npc) => npc.groupDps == null ? npc : {
    ...npc, groupDps: Math.floor(npc.groupDps) + Number(up.has(npc)),
  });
}

export function groupDamage(npc: Npc): number | null {
  return npc.groupDps ?? (npc.dps == null ? null : npc.dps * npc.quantity);
}

export function wavePressure(wave: Wave): string {
  const high = formatQuantity(wave.dpsTotal) + ' DPS';
  if (!wave.npcs.some(optionalNpc)) return high;
  const core = wave.npcs.filter((npc) => !optionalNpc(npc));
  if (!core.length) return high + ' if present';
  const low = core.reduce((sum, npc) => sum + (groupDamage(npc) ?? 0), 0);
  return formatQuantity(low) + '–' + high;
}
