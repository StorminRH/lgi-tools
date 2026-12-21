import { expect, test } from 'vitest';
import { seatOrderedLayout } from '../chain/stub-layout';
import { layoutFacts } from './__tests__/layout-facts-fixture';
import { compassKernel } from './compass';
import { deriveChainTree } from './facts';
import { DEFAULT_LAYOUT_CONFIG, type LayoutFacts } from './layout-contract';
import {
  chainPrefix,
  generateChainTimeline,
  movedSystems,
  PROOF_CORPUS,
  type ChainTimeline,
} from './proof-kit';

const A = 31_000_001;
const B = 31_000_002;
const C = 31_000_003;
const D = 31_000_004;
const E = 31_000_005;

const PROPORTIONAL = {
  ...DEFAULT_LAYOUT_CONFIG,
  wedgePolicy: 'proportional' as const,
  siblingSpread: 3,
};
const FIXED_SLOT = { ...DEFAULT_LAYOUT_CONFIG, wedgePolicy: 'fixed-slot' as const };

function factsWithStubs(timeline: ChainTimeline, size: number): LayoutFacts {
  const prefix = chainPrefix(timeline, size);
  const rootId = prefix.systems[0]?.systemId ?? 31_000_001;
  return seatOrderedLayout({
    systems: prefix.systems,
    connections: prefix.connections.map((edge, index) => ({
      _id: `e${index}`,
      fromSystemId: edge.fromSystemId,
      toSystemId: edge.toSystemId,
      _creationTime: (timeline.connectionSteps[index] ?? size) * 10,
    })),
    stubRows: Array.from({ length: size }, (_, index) => ({
      connectionId: `stub-${index}`,
      fromSystemId: rootId,
      layoutSystemId: -(index + 1),
      _creationTime: (index + 1) * 10 + 1,
    })),
    slotHolders: [],
  }).facts;
}

test('replays every corpus chain spawn by spawn under the fixed-slot posture, with and without stub rows appending: no attached node ever moves', async () => {
  const replays = [
    ['plain', chainPrefix],
    ['with stubs', factsWithStubs],
  ] as const;
  for (const [label, factsAt] of replays) {
    for (const entry of PROOF_CORPUS) {
      const full = generateChainTimeline(entry);
      let beforeFacts = factsAt(full, 1);
      let before = await compassKernel(beforeFacts, FIXED_SLOT);
      for (let size = 2; size <= entry.size; size += 1) {
        const afterFacts = factsAt(full, size);
        const after = await compassKernel(afterFacts, FIXED_SLOT);
        const parked = new Set([
          ...deriveChainTree(beforeFacts).orphans,
          ...deriveChainTree(afterFacts).orphans,
        ]);
        const moved = movedSystems(before, after).filter(
          (systemId) => !parked.has(systemId),
        );
        expect(
          moved,
          `${label}: seed ${entry.seed} step ${size - 1}→${size} moved attached nodes`,
        ).toEqual([]);
        beforeFacts = afterFacts;
        before = after;
      }
    }
  }
});

test('a proportional first child moves nothing, and filling a sector re-spreads exactly the sibling group with its subtree', async () => {
  const lone = await compassKernel(layoutFacts([A, B], [[A, B]]), PROPORTIONAL);
  const firstChild = await compassKernel(layoutFacts([A, B, C], [[A, B], [B, C]]), PROPORTIONAL);
  expect(movedSystems(lone, firstChild)).toEqual([]);

  const filled = await compassKernel(
    layoutFacts([A, B, C, D], [[A, B], [B, C], [B, D]]),
    PROPORTIONAL,
  );
  expect(movedSystems(firstChild, filled)).toEqual([C]);

  const before = await compassKernel(
    layoutFacts([A, B, C, E], [[A, B], [B, C], [C, E]]),
    PROPORTIONAL,
  );
  const after = await compassKernel(
    layoutFacts([A, B, C, E, D], [[A, B], [B, C], [C, E], [B, D]]),
    PROPORTIONAL,
  );
  expect(movedSystems(before, after)).toEqual([C, E]);
});
