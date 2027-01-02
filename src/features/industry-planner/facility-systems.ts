import { getSystemFacts } from '@/data/eve-data/character-facts';
import type { SystemSearchEntry } from '@/data/eve-data/systems-search';

/** Resolve only the systems a profile or the account's structures actually use. */
export async function facilitySystems(rows: readonly { systemId: number | null }[]) {
  const ids = rows.flatMap(row => row.systemId === null || row.systemId > 2_147_483_647 ? [] : [row.systemId]);
  const systems = new Map<number, SystemSearchEntry>();
  if (ids.length === 0) return systems;
  for (const [id, { name, security }] of await getSystemFacts(ids)) {
    systems.set(id, { id, name, security });
  }
  return systems;
}
