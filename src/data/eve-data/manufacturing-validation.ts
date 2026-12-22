import { randomUUID } from 'node:crypto';
import { inArray, sql } from 'drizzle-orm';
import { groupBy } from '@/lib/array';
import type { AnyPgDb } from '@/lib/db-types';
import { InvalidSdeCandidate } from './sde-failure';
import { blueprintFlatMaterials, blueprintTrees } from './schema';
import { buildIndexesFromActivities, readResolverInputs, type Indexes, type Material } from './tree-resolver';
import type { TreeNode } from './types';

const SAMPLE_SIZE = 100;

// Select from the source recipes alone. A damaged tree or missing flat row
// must never make a blueprint ineligible for inspection.
async function sampleRecipes(db: AnyPgDb, seed: string) {
  const rows = await readResolverInputs(db);
  const indexes = buildIndexesFromActivities(rows);
  const eligible = [];
  for (const { blueprintTypeId: id, activities, published } of rows) {
    const product = activities.manufacturing?.products?.[0];
    const inputs = indexes.blueprintMaterials.get(id);
    if (!published || !product || !inputs || activities.reaction) continue;
    const composite = inputs.some(m => indexes.productToBlueprint.has(m.typeId));
    eligible.push({ id, product: product.typeID, composite });
  }

  // Randomize within product groups, then rotate across groups and across
  // category/complexity pairs. A fresh seed also allows replay on failure.
  const sample = await db.execute<{ id: number }>(sql`
    WITH recipes AS (
      SELECT r.id, r.composite, g.category_id, t.group_id, md5(${seed} || ':' || r.id::text) AS draw
      FROM jsonb_to_recordset(${JSON.stringify(eligible)}::jsonb) r(id int, product int, composite boolean)
      JOIN eve_types t ON t.id = r.product AND t.published
      JOIN eve_groups g ON g.id = t.group_id
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY group_id, composite ORDER BY draw) AS group_rank
      FROM recipes
    )
    SELECT id FROM ranked
    ORDER BY row_number() OVER (PARTITION BY category_id, composite ORDER BY group_rank, draw), draw
    LIMIT ${SAMPLE_SIZE}
  `);
  if (sample.length !== SAMPLE_SIZE) {
    throw new InvalidSdeCandidate(`only ${sample.length} eligible manufacturing blueprints`);
  }
  const ids = Array.from(sample, (row: { id: number }) => row.id);
  return { indexes, ids };
}

function checkedProducer(indexes: Indexes, input: Material, node: TreeNode) {
  if (node.typeId !== input.typeId || node.quantity !== input.quantity) throw new Error('input quantity');
  const producer = indexes.productToBlueprint.get(node.typeId);
  if (!producer) {
    if (node.producedBy || node.inputs?.length !== 0) throw new Error('raw material');
    return;
  }
  const runs = node.quantity / producer.quantityPerRun;
  if (node.producedBy?.blueprintTypeId !== producer.blueprintTypeId
    || node.producedBy.quantityPerRun !== producer.quantityPerRun
    || node.producedBy.runsNeeded !== runs) throw new Error('component runs');
  return node.producedBy;
}

// Check every edge against the source, including nested reactions. Recompute
// one-run raw demand from the stored tree, without using the resolver's flat
// walk. Child recipes describe one run even when only a fraction is needed.
function checkTree(indexes: Indexes, id: number, nodes: TreeNode[]): Map<number, number> {
  const inputs = indexes.blueprintMaterials.get(id) ?? [];
  if (!Array.isArray(nodes) || nodes.length !== inputs.length) throw new Error('input count');
  const totals = new Map<number, number>();
  for (const [i, input] of inputs.entries()) {
    const node = nodes[i]!;
    const producer = checkedProducer(indexes, input, node);
    if (!producer) {
      totals.set(node.typeId, (totals.get(node.typeId) ?? 0) + node.quantity);
      continue;
    }
    const child = checkTree(indexes, producer.blueprintTypeId, node.inputs);
    for (const [raw, amount] of child) totals.set(raw, (totals.get(raw) ?? 0) + amount * producer.runsNeeded);
  }
  return totals;
}

export async function validateManufacturing(db: AnyPgDb, seed: string = randomUUID()) {
  const { indexes, ids } = await sampleRecipes(db, seed);
  const trees = await db.select().from(blueprintTrees).where(inArray(blueprintTrees.blueprintTypeId, ids));
  const flat = await db.select().from(blueprintFlatMaterials).where(inArray(blueprintFlatMaterials.blueprintTypeId, ids));
  const byId = new Map(trees.map(row => [row.blueprintTypeId, row.treeJson]));
  const byBlueprint = groupBy(flat, row => row.blueprintTypeId);
  for (const id of ids) {
    try {
      const tree = byId.get(id);
      if (!tree) throw new Error('missing tree');
      const remaining = new Map(byBlueprint.get(id)?.map(row => [row.rawMaterialTypeId, row.totalQuantity]));
      for (const [raw, quantity] of checkTree(indexes, id, tree)) {
        const rounded = Math.round(quantity);
        if (rounded <= 0) continue;
        if (remaining.get(raw) !== BigInt(rounded)) throw new Error(`raw type ${raw}`);
        remaining.delete(raw);
      }
      if (remaining.size) throw new Error('extra raw materials');
    } catch (error) {
      throw new InvalidSdeCandidate(`manufacturing calculation for blueprint ${id} (seed ${seed})`, { cause: error });
    }
  }
  return ids;
}
