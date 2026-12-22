import { breadthFirst, type Neighbours } from '@/lib/graph';
import type { AdjacencyEntry } from './universe-assets';

const TRADE_HUBS = [
  { id: 30_000_142, name: 'Jita' },
  { id: 30_002_187, name: 'Amarr' },
  { id: 30_002_659, name: 'Dodixie' },
  { id: 30_002_510, name: 'Rens' },
  { id: 30_002_053, name: 'Hek' },
] as const;

export interface HubJump {
  readonly id: (typeof TRADE_HUBS)[number]['id'];
  readonly name: (typeof TRADE_HUBS)[number]['name'];
  readonly jumps: number | null;
}

export type HubJumpTuple = readonly [
  HubJump,
  HubJump,
  HubJump,
  HubJump,
  HubJump,
];

const HUB_ORDER = new Map(
  TRADE_HUBS.map((hub, index) => [hub.id, index]),
);

function compareHubJumps(left: HubJump, right: HubJump): number {
  if (left.jumps === null && right.jumps === null) {
    return (HUB_ORDER.get(left.id) ?? 0) - (HUB_ORDER.get(right.id) ?? 0);
  }
  if (left.jumps === null) return 1;
  if (right.jumps === null) return -1;
  if (left.jumps !== right.jumps) return left.jumps - right.jumps;
  return (HUB_ORDER.get(left.id) ?? 0) - (HUB_ORDER.get(right.id) ?? 0);
}

type Depth = (systemId: number, hubIndex: number) => number | null;

function walkHubs(neighbours: Neighbours): Depth {
  const walks = TRADE_HUBS.map(hub => breadthFirst([hub.id], neighbours));
  return (id, hub) => walks[hub]!.get(id)?.depth ?? null;
}

// Row-major alongside the sorted adjacency list. Changing hub order or
// layout also changes the immutable universe format.
export function prepareHubDistances(adjacency: readonly AdjacencyEntry[]): (number | null)[] {
  const gates = new Map(adjacency);
  const depth = walkHubs(id => gates.get(id) ?? []);
  return adjacency.flatMap(([id]) => TRADE_HUBS.map((_, index) => depth(id, index)));
}

function lookup(depth: Depth) {
  const cache = new Map<number, HubJumpTuple>();
  return (systemId: number): HubJumpTuple => {
    const cached = cache.get(systemId);
    if (cached) return cached;
    const rows = TRADE_HUBS.map((hub, index) => ({
      ...hub, jumps: depth(systemId, index),
    })).sort(compareHubJumps);
    const result: HubJumpTuple = [rows[0]!, rows[1]!, rows[2]!, rows[3]!, rows[4]!];
    cache.set(systemId, result);
    return result;
  };
}

/** Null when the list does not match the graph. The caller then walks the gates. */
export function preparedHubLookup(adjacency: readonly AdjacencyEntry[], distances: readonly (number | null)[]) {
  if (distances.length !== adjacency.length * TRADE_HUBS.length) return null;
  const offsets = new Map(adjacency.map(([id], index) => [id, index * TRADE_HUBS.length]));
  return lookup((id, hub) => {
    const offset = offsets.get(id);
    if (offset === undefined) return TRADE_HUBS[hub]!.id === id ? 0 : null;
    return distances[offset + hub] ?? null;
  });
}

/** A new client may still receive the previous layout from an older deployment. */
export function buildHubJumpIndex(neighbours: Neighbours) {
  let depth: Depth | undefined;
  return lookup((id, hub) => (depth ??= walkHubs(neighbours))(id, hub));
}
