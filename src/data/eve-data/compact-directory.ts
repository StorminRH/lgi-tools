import type { SystemDirectoryAsset, SystemDirectoryEntry } from './universe-assets';
import { WORMHOLE_EFFECTS } from './wormhole-contract';

export type SystemRow = [number, string, number, number | null, number | null, number | null];
export interface CompactDirectory {
  version: string;
  regions: string[];
  rows: SystemRow[];
}

export function packDirectory({ version, systems }: SystemDirectoryAsset): CompactDirectory {
  const regions = new Map<string, number>();
  const rows = systems.map(({ id, name, regionName, whClassId, security, effect }): SystemRow => {
    if (!regions.has(regionName)) regions.set(regionName, regions.size);
    return [id, name, regions.get(regionName)!, whClassId, security, effect === null ? null : WORMHOLE_EFFECTS.indexOf(effect)];
  });
  return { version, regions: [...regions.keys()], rows };
}

function validIndex(value: unknown, length: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < length;
}

function validRow(row: unknown, count: number): boolean {
  if (!Array.isArray(row) || row.length !== 6) return false;
  const [id, name, region, wh, security, effect] = row;
  return Number.isSafeInteger(id) && typeof name === 'string' && validIndex(region, count)
    && (wh === null || Number.isSafeInteger(wh))
    && (security === null || Number.isFinite(security))
    && (effect === null || validIndex(effect, WORMHOLE_EFFECTS.length));
}

export function isCompactDirectory(data: unknown): data is CompactDirectory {
  if (typeof data !== 'object' || data === null || !('regions' in data) || !('rows' in data)) return false;
  const { regions, rows } = data;
  return 'version' in data && typeof data.version === 'string' && data.version.length > 0 && data.version.length <= 64
    && Array.isArray(regions) && regions.every(region => typeof region === 'string')
    && Array.isArray(rows) && rows.every(row => validRow(row, regions.length));
}

export function unpackDirectory({ regions, rows }: CompactDirectory): SystemDirectoryEntry[] {
  return rows.map(([id, name, region, whClassId, security, effect]) => ({
    id, name, regionName: regions[region]!, whClassId, security,
    effect: effect === null ? null : WORMHOLE_EFFECTS[effect]!,
  }));
}
