import { chunk } from '@/lib/array';
import type { UniverseDataset } from './universe';
import { postUniverseNames } from './universe-names';

const ESI_UNIVERSE_NAMES_POST_MAX = 1000;

/** Enrich the parsed candidate before opening the database import transaction. */
export async function resolveNpcStationNames(
  stations: UniverseDataset['stations'],
): Promise<{ resolved: number }> {
  const unnamed = stations.filter(station => station.industryCapable && station.name == null);
  let resolved = 0;
  for (const batch of chunk(unnamed, ESI_UNIVERSE_NAMES_POST_MAX)) {
    try {
      const requested = new Map(batch.map(station => [station.id, station]));
      const posted = await postUniverseNames([...requested.keys()]);
      if (!posted.ok) throw new Error(`ESI /universe/names/ ${posted.status}`);

      for (const row of posted.data) {
        const station = requested.get(row.id);
        if (!station || row.category !== 'station' || !row.name.trim()) continue;
        station.name = row.name;
        requested.delete(row.id);
        resolved++;
      }
    } catch (err) {
      console.warn(
        `Station-name resolution skipped a batch of ${batch.length}: ${String(err)}`,
      );
    }
  }
  return { resolved };
}
