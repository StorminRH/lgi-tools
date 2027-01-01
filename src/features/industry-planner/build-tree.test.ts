import { describe, expect, it } from 'vitest';
import type { TypeLabel } from '@/data/eve-data/queries';
import { computeHeights } from '@/data/eve-data/tree-resolver';
import type { TreeNode } from '@/data/eve-data/types';
import { buildQuantities, toBuildTree } from './build-tree';

function fixture() {
  const tree: TreeNode[] = [
    {
      typeId: 2,
      quantity: 3,
      producedBy: { blueprintTypeId: 1002, quantityPerRun: 1, runsNeeded: 3 },
      inputs: [{ typeId: 99, quantity: 100, inputs: [] }],
    },
    {
      typeId: 3,
      quantity: 5,
      producedBy: { blueprintTypeId: 1003, quantityPerRun: 10, runsNeeded: 0.5 },
      inputs: [{ typeId: 98, quantity: 4, inputs: [] }],
    },
    { typeId: 4, quantity: 7, inputs: [] },
  ];
  const labels = new Map<number, TypeLabel>([
    [1, { name: 'Wolf', groupId: 324, groupName: 'Assault Frigate', categoryId: 6, categoryName: 'Ship' }],
    [2, { name: 'Component', groupId: 334, groupName: 'Construction Components', categoryId: 4, categoryName: 'Material' }],
    [3, { name: 'Reaction Output', groupId: 429, groupName: 'Composite', categoryId: 4, categoryName: 'Material' }],
    [4, { name: 'Direct Raw', groupId: 18, groupName: 'Mineral', categoryId: 4, categoryName: 'Material' }],
    [98, { name: 'Moon Goo', groupId: 427, groupName: 'Moon Materials', categoryId: 4, categoryName: 'Material' }],
    [99, { name: 'Tritanium', groupId: 18, groupName: 'Mineral', categoryId: 4, categoryName: 'Material' }],
  ]);
  const activityByBlueprint = new Map<number, number>([
    [1002, 1],
    [1003, 11],
  ]);
  return { tree, labels, activityByBlueprint };
}

function build() {
  const { tree, labels, activityByBlueprint } = fixture();
  return toBuildTree({
    tree,
    labels,
    heights: computeHeights(tree),
    activityByBlueprint,
    product: { typeId: 1, quantityPerRun: 1, activityId: 1 },
  });
}

describe('toBuildTree', () => {
  it('reconstructs exactly the same fractional quantities from the compact planner payload', () => {
    const { tree } = fixture();
    const product = { typeId: 1, quantityPerRun: 1 };
    expect(buildQuantities(tree, product)).toEqual(build().buildTree);
    expect(buildQuantities([], product)).toEqual([]);
  });

  it('roots the tree at the product with its inputs nested beneath', () => {
    const { buildTree, rootHeight } = build();
    expect(buildTree).toHaveLength(1);
    const root = buildTree[0]!;
    expect(root.typeId).toBe(1);
    expect(root.quantity).toBe(1);
    expect(root.inputs.map((n) => n.typeId).sort()).toEqual([2, 3, 4]);
    expect(rootHeight).toBe(2);
  });

  it('multiplies quantities down by each parent run, on the marginal basis', () => {
    const root = build().buildTree[0]!;
    const byId = new Map(root.inputs.map((n) => [n.typeId, n]));
    expect(byId.get(2)!.inputs[0]!.quantity).toBe(300);
    expect(byId.get(3)!.inputs[0]!.quantity).toBe(2);
  });

  it('labels every node from an in-game identifier — never an invented bucket', () => {
    const d = build().buildNodeDisplay;
    expect(d[1]).toMatchObject({ label: 'Assault Frigate', tone: 'teal', isRaw: false, height: 2 });
    expect(d[2]).toMatchObject({ label: 'Construction Components', tone: 'blue', isRaw: false });
    expect(d[3]).toMatchObject({ label: 'Reaction', tone: 'purple', isRaw: false });
    expect(d[4]).toMatchObject({ label: 'Mineral', isRaw: true });
    expect(d[99]).toMatchObject({ isRaw: true, height: 0 });
  });

  it('returns an empty tree when the blueprint has no resolved inputs', () => {
    const empty = toBuildTree({
      tree: [],
      labels: new Map(),
      heights: new Map(),
      activityByBlueprint: new Map(),
      product: { typeId: 1, quantityPerRun: 1, activityId: 1 },
    });
    expect(empty.buildTree).toEqual([]);
    expect(empty.rootHeight).toBe(0);
  });
});
