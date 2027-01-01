import type { TypeLabel } from '@/data/eve-data/queries';
import type { TreeNode } from '@/data/eve-data/types';
import { unresolvedName } from '@/lib/format/names';
import { classifyBuildNode } from './industry-styles';
import type { BuildNode, BuildNodeDisplay } from './types';

/** Reconstruct the display quantities from the single tree sent to the browser. */
export function buildQuantities(
  tree: TreeNode[],
  product: { typeId: number; quantityPerRun: number },
  visit?: (node: TreeNode) => void,
): BuildNode[] {
  if (tree.length === 0) return [];
  const walk = (nodes: TreeNode[], parentRuns: number): BuildNode[] =>
    nodes.map(node => {
      visit?.(node);
      const quantity = node.quantity * parentRuns;
      const inputs = node.producedBy ? walk(node.inputs, quantity / node.producedBy.quantityPerRun) : [];
      return { typeId: node.typeId, quantity, inputs };
    });
  return [{ typeId: product.typeId, quantity: product.quantityPerRun, inputs: walk(tree, 1) }];
}

export function toBuildTree(args: {
  tree: TreeNode[];
  labels: Map<number, TypeLabel>;
  heights: Map<number, number>;
  activityByBlueprint: Map<number, number>;
  product: { typeId: number; quantityPerRun: number; activityId: number };
}): {
  buildTree: BuildNode[];
  buildNodeDisplay: Record<number, BuildNodeDisplay>;
  rootHeight: number;
} {
  const { tree, labels, heights, activityByBlueprint, product } = args;
  const display: Record<number, BuildNodeDisplay> = {};

  const recordDisplay = (typeId: number, isRaw: boolean, activityId: number | undefined) => {
    if (display[typeId]) return;
    const l = labels.get(typeId);
    const cls = classifyBuildNode({
      isRaw,
      isRoot: false,
      activityId,
      groupName: l?.groupName ?? '',
      categoryName: l?.categoryName ?? '',
    });
    display[typeId] = {
      name: l?.name ?? unresolvedName('type', typeId),
      height: heights.get(typeId) ?? 0,
      isRaw,
      label: cls.label,
      tone: cls.tone,
    };
  };

  const buildTree = buildQuantities(tree, product, node => {
    const activityId = node.producedBy ? activityByBlueprint.get(node.producedBy.blueprintTypeId) : undefined;
    recordDisplay(node.typeId, !node.producedBy, activityId);
  });
  if (buildTree.length === 0) return { buildTree, buildNodeDisplay: display, rootHeight: 0 };
  const rootHeight = 1 + Math.max(...tree.map((n) => heights.get(n.typeId) ?? 0));
  const rl = labels.get(product.typeId);
  const rootCls = classifyBuildNode({
    isRaw: false,
    isRoot: true,
    activityId: product.activityId,
    groupName: rl?.groupName ?? '',
    categoryName: rl?.categoryName ?? '',
  });
  display[product.typeId] = {
    name: rl?.name ?? unresolvedName('type', product.typeId),
    height: rootHeight,
    isRaw: false,
    label: rootCls.label,
    tone: rootCls.tone,
  };

  return { buildTree, buildNodeDisplay: display, rootHeight };
}
