import { expect, test } from 'vitest';
import { layoutFacts } from './__tests__/layout-facts-fixture';
import { deriveChainTree, treeLinkClaim } from './facts';

const A = 31_000_001;
const B = 31_000_002;
const C = 31_000_003;
const D = 31_000_004;
const E = 31_000_005;

test('resolves the root from creation order or a present override, and derives nothing from empty or single-system facts', () => {
  expect(deriveChainTree(layoutFacts([B, A, C])).rootSystemId).toBe(B);

  const overridden = deriveChainTree(layoutFacts([A, B, C], [[A, B], [B, C]], C));
  expect(overridden.rootSystemId).toBe(C);
  expect(overridden.parents.get(B)).toBe(C);
  expect(overridden.parents.get(A)).toBe(B);

  // An override naming an absent system falls back to creation order.
  const absent = deriveChainTree(layoutFacts([A, B], [[A, B]], D));
  expect(absent.rootSystemId).toBe(A);
  expect(absent.parents.get(B)).toBe(A);

  const empty = deriveChainTree(layoutFacts([]));
  expect(empty.rootSystemId).toBeNull();
  expect(empty.parents.size).toBe(0);
  expect(empty.childrenInOrder.size).toBe(0);
  expect(empty.loopEdges).toEqual([]);
  expect(empty.orphans).toEqual([]);

  const single = deriveChainTree(layoutFacts([A]));
  expect(single.rootSystemId).toBe(A);
  expect(single.parents.size).toBe(0);
  expect(single.orphans).toEqual([]);
});

test('pinned single-pass diamond: immediate attachment feeds later edges in the same pass', () => {
  const tree = deriveChainTree(layoutFacts([A, B, C], [[A, C], [B, C], [A, B]]));
  expect(tree.rootSystemId).toBe(A);
  expect(tree.parents.get(C)).toBe(A);
  expect(tree.parents.get(B)).toBe(C);
  expect(tree.loopEdges).toEqual([{ fromSystemId: A, toSystemId: B }]);
});

test('pinned multi-pass: a skipped edge attaches on a later pass and stays a tree edge', () => {
  const tree = deriveChainTree(layoutFacts([A, B, C], [[B, C], [A, B]]));
  expect(tree.parents.get(B)).toBe(A);
  expect(tree.parents.get(C)).toBe(B);
  expect(tree.loopEdges).toEqual([]);
});

test('classifies a cycle-closing edge as loop-closing with zero positional influence', () => {
  const tree = deriveChainTree(layoutFacts([A, B, C], [[A, B], [B, C], [C, A]]));
  expect(tree.parents.get(B)).toBe(A);
  expect(tree.parents.get(C)).toBe(B);
  expect(tree.loopEdges).toEqual([{ fromSystemId: C, toSystemId: A }]);
  expect(tree.parents.has(A)).toBe(false);
});

test('classifies duplicate edges between one pair as loop-closing', () => {
  const tree = deriveChainTree(layoutFacts([A, B], [[A, B], [A, B], [B, A]]));
  expect(tree.parents.get(B)).toBe(A);
  expect(tree.loopEdges).toEqual([
    { fromSystemId: A, toSystemId: B },
    { fromSystemId: B, toSystemId: A },
  ]);
});

test('classifies self edges as loop-closing, including one arriving before its system attaches', () => {
  const tree = deriveChainTree(layoutFacts([A, B], [[B, B], [A, B]]));
  expect(tree.parents.get(B)).toBe(A);
  expect(tree.loopEdges).toEqual([{ fromSystemId: B, toSystemId: B }]);
});

test('records children in attachment order derived from creation-ordered edges', () => {
  const tree = deriveChainTree(
    layoutFacts([A, B, C, D, E], [[A, C], [A, B], [B, D], [A, E]]),
  );
  expect(tree.childrenInOrder.get(A)).toEqual([C, B, E]);
  expect(tree.childrenInOrder.get(B)).toEqual([D]);
  expect(tree.childrenInOrder.has(C)).toBe(false);
});

test('appending a leaf edge never reorders existing attachments, even in blocked histories', () => {
  const before = deriveChainTree(layoutFacts([A, B, C], [[B, C], [A, B]]));
  const after = deriveChainTree(layoutFacts([A, B, C, D], [[B, C], [A, B], [B, D]]));
  expect(before.attachmentOrder).toEqual([A, B, C]);
  expect(after.attachmentOrder).toEqual([A, B, C, D]);
  expect(after.childrenInOrder.get(B)).toEqual([C, D]);
});

test('a new connection joining two already-attached systems is loop-closing, never a reparent', () => {
  const before = deriveChainTree(layoutFacts([A, B, C], [[B, C], [A, B]]));
  const after = deriveChainTree(layoutFacts([A, B, C], [[B, C], [A, B], [A, C]]));
  expect(before.parents.get(C)).toBe(B);
  expect(after.parents.get(C)).toBe(B);
  expect(after.loopEdges).toEqual([{ fromSystemId: A, toSystemId: C }]);
});

test('every prefix of a history derives a strict prefix of the final attachment order', () => {
  const connections: (readonly [number, number])[] = [
    [C, E],
    [A, B],
    [B, C],
    [A, D],
  ];
  const ids = [A, B, C, D, E];
  let previous: readonly number[] = [];
  for (let count = 0; count <= connections.length; count += 1) {
    const tree = deriveChainTree(layoutFacts(ids, connections.slice(0, count)));
    expect(tree.attachmentOrder.slice(0, previous.length)).toEqual(previous);
    previous = tree.attachmentOrder;
  }
  expect(previous).toEqual([A, B, C, E, D]);
});

test('parks unreachable systems as orphans in creation order and gives unknown endpoints no influence until they arrive', () => {
  expect(deriveChainTree(layoutFacts([A, D, B, C], [[A, B], [B, C]])).orphans).toEqual([D]);

  // A disconnected pair stays orphaned even when linked to each other.
  const pair = deriveChainTree(layoutFacts([A, C, D], [[C, D]]));
  expect(pair.orphans).toEqual([C, D]);
  expect(pair.loopEdges).toEqual([]);
  expect(pair.parents.size).toBe(0);

  const before = deriveChainTree(layoutFacts([A], [[A, B]]));
  expect(before.parents.size).toBe(0);
  expect(before.loopEdges).toEqual([]);
  const after = deriveChainTree(layoutFacts([A, B], [[A, B]]));
  expect(after.parents.get(B)).toBe(A);
});

test('claims the first link joining a parent and child solid in either direction and every other link as a loop', () => {
  const { parents } = deriveChainTree(layoutFacts([A, B, C, D], [[A, B], [B, C], [A, D]]));
  const isSolid = treeLinkClaim(parents);

  expect(isSolid(C, B)).toBe(true);
  expect(isSolid(B, C)).toBe(false);
  expect(isSolid(A, B)).toBe(true);
  expect(isSolid(A, B)).toBe(false);
  expect(isSolid(B, D)).toBe(false);
  expect(isSolid(A, C)).toBe(false);
  expect(isSolid(D, D)).toBe(false);
  expect(isSolid(A, E)).toBe(false);
  expect(isSolid(D, A)).toBe(true);

  expect(treeLinkClaim(parents)(A, B)).toBe(true);
});

test('marks links inside an orphan component as loops, which loopEdges leaves out', () => {
  const tree = deriveChainTree(layoutFacts([A, C, D], [[C, D]]));
  const isSolid = treeLinkClaim(tree.parents);

  expect(isSolid(C, D)).toBe(false);
  expect(isSolid(D, C)).toBe(false);
  expect(tree.loopEdges).toEqual([]);
});
