import { inArray } from 'drizzle-orm';
import { db } from '@/db';
import { chunk, dedupe } from '@/lib/array';
import type { AnyPgDb } from '@/lib/db-types';
import { unresolvedName } from '@/lib/format/names';
import { pickBlueprintOutput } from '@/data/eve-data/blueprint-shaping';
import { beginPlannerAssets, readPlannerAsset } from '@/data/eve-data/planner-assets';
import { blueprintTrees } from '@/data/eve-data/schema';
import { DOGMA_ATTR_MANUFACTURE_TIME_PER_LEVEL } from '@/data/eve-data/constants';
import {
  getBlueprintActivities,
  indexBlueprintActivities,
  getBlueprintOutput,
  getBlueprintSearchRows,
  getBlueprintTree,
  readIndustryTargetFilters,
  type BlueprintOutput,
  getTypeAttributesBatch,
  getTypeLabels,
  getTypeNames,
  type TypeLabel,
} from '@/data/eve-data/queries';
import { matchingFilterIds, type TargetFilter } from '@/data/eve-data/structures';
import { computeHeights, readResolverInputs } from '@/data/eve-data/tree-resolver';
import { isRenderableCategory } from '@/data/eve-data/type-images';
import type { TreeNode } from '@/data/eve-data/types';
import { collectBlueprintTypeIds, collectRawTypeIds, productTypeByBlueprint } from './build-batch';
import { toBuildTree } from './build-tree';
import { classifyRaw } from './industry-styles';
import type { BlueprintIndexEntry, BlueprintStructure } from './types';

export function collectTreeTypeIds(nodes: TreeNode[], acc: number[] = []): number[] {
  for (const node of nodes) {
    acc.push(node.typeId);
    if (node.inputs.length > 0) collectTreeTypeIds(node.inputs, acc);
  }
  return acc;
}

function bucketRawCategories(
  rawTypeIds: number[],
  labels: Map<number, TypeLabel>,
): Pick<BlueprintStructure, 'materialCategory' | 'materialCategories'> {
  const materialCategory: Record<number, string> = {};
  const seenCategory = new Map<
    string,
    { tone: BlueprintStructure['materialCategories'][number]['tone']; order: number }
  >();
  for (const rawTypeId of rawTypeIds) {
    const l = labels.get(rawTypeId);
    const cat = classifyRaw(l?.groupName ?? '', l?.categoryName ?? '');
    materialCategory[rawTypeId] = cat.label;
    seenCategory.set(cat.label, { tone: cat.tone, order: cat.order });
  }
  const materialCategories = [...seenCategory.entries()]
    .sort((a, b) => a[1].order - b[1].order)
    .map(([label, c]) => ({ label, tone: c.tone }));
  return { materialCategory, materialCategories };
}

async function nodeTimeSkillsFor(
  database: AnyPgDb,
  activitySets: ReturnType<typeof indexBlueprintActivities>,
): Promise<BlueprintStructure['nodeTimeSkills']> {
  const requiredByBlueprint = new Map<number, { typeId: number; level: number }[]>();
  const skillIds = new Set<number>();
  for (const [bp, { activities }] of activitySets) {
    const manufacturing = activities.find((activity) => activity.name === 'manufacturing');
    if (manufacturing === undefined || manufacturing.skills.length === 0) continue;
    requiredByBlueprint.set(bp, manufacturing.skills);
    for (const skill of manufacturing.skills) skillIds.add(skill.typeId);
  }
  const [skillAttrs, skillNames] = await Promise.all([
    getTypeAttributesBatch([...skillIds], database),
    getTypeNames([...skillIds], database),
  ]);
  const nodeTimeSkills: BlueprintStructure['nodeTimeSkills'] = {};
  for (const [bp, skills] of requiredByBlueprint) {
    const timeSkills = skills.flatMap((skill) => {
      const pct = skillAttrs.get(skill.typeId)?.[DOGMA_ATTR_MANUFACTURE_TIME_PER_LEVEL];
      return typeof pct === 'number' && pct !== 0
        ? [
            {
              skillTypeId: skill.typeId,
              skillName: skillNames.get(skill.typeId) ?? unresolvedName('skill', skill.typeId),
              timePctPerLevel: pct,
            },
          ]
        : [];
    });
    if (timeSkills.length > 0) nodeTimeSkills[bp] = timeSkills;
  }
  return nodeTimeSkills;
}

type Recipe = { blueprintId: number; chosen: BlueprintOutput; tree: TreeNode[] };

async function plannerContext(database: AnyPgDb, facts: ReturnType<typeof indexBlueprintActivities>) {
  const [targetFilters, skills] = await Promise.all([
    readIndustryTargetFilters(database),
    nodeTimeSkillsFor(database, facts),
  ]);
  return { facts, targetFilters, skills };
}

type PlannerContext = Awaited<ReturnType<typeof plannerContext>>;

function recipeLabels(database: AnyPgDb, recipes: Recipe[]) {
  const ids = recipes.flatMap(({ chosen, tree }) => collectTreeTypeIds(tree, [chosen.productTypeId]));
  return getTypeLabels(dedupe(ids), database);
}

// Only project this recipe's IDs. Adjacent recipes in the batch must never
// contribute a label, skill or activity to another blueprint.
function assembleStructure(
  { blueprintId, chosen, tree }: Recipe,
  labels: Map<number, TypeLabel>,
  { facts, targetFilters, skills }: PlannerContext,
): BlueprintStructure {
  const rawTypeIds = collectRawTypeIds(tree);
  const activityByBlueprint = new Map<number, number>();
  const topJobSeconds = facts.get(blueprintId)?.seconds ?? null;
  const nodeJobSeconds: Record<number, number> = {};
  const nodeActivityByBlueprint: Record<number, number> = { [blueprintId]: chosen.activityId };
  const nodeTimeSkills: BlueprintStructure['nodeTimeSkills'] = {};
  for (const id of collectBlueprintTypeIds(tree, blueprintId)) {
    const fact = facts.get(id);
    if (fact?.seconds != null) nodeJobSeconds[id] = fact.seconds;
    if (fact?.producing != null) {
      activityByBlueprint.set(id, fact.producing);
      nodeActivityByBlueprint[id] = fact.producing;
    }
    if (skills[id]) nodeTimeSkills[id] = skills[id];
  }
  const materialNames: Record<number, string> = {};
  for (const id of collectTreeTypeIds(tree, [chosen.productTypeId])) {
    const label = labels.get(id);
    if (label) materialNames[id] = label.name;
  }
  const { materialCategory, materialCategories } = bucketRawCategories(rawTypeIds, labels);

  const { buildTree, buildNodeDisplay, rootHeight } = toBuildTree({
    tree,
    labels,
    heights: computeHeights(tree),
    activityByBlueprint,
    product: {
      typeId: chosen.productTypeId,
      quantityPerRun: chosen.quantity,
      activityId: chosen.activityId,
    },
  });

  return {
    blueprintTypeId: blueprintId,
    activityId: chosen.activityId,
    product: {
      typeId: chosen.productTypeId,
      name: materialNames[chosen.productTypeId] ?? unresolvedName('type', chosen.productTypeId),
      quantityPerRun: chosen.quantity,
      renderable: isRenderableCategory(labels.get(chosen.productTypeId)?.categoryName ?? ''),
    },
    tree,
    buildTree,
    buildNodeDisplay,
    rootHeight,
    materialCategory,
    materialCategories,
    materialNames,
    topJobSeconds,
    nodeJobSeconds,
    nodeActivityByBlueprint,
    nodeFilterIds: nodeFilterIdsFor(
      productTypeByBlueprint(tree, { blueprintTypeId: blueprintId, productTypeId: chosen.productTypeId }),
      labels,
      targetFilters,
    ),
    nodeTimeSkills,
  };
}

function nodeFilterIdsFor(
  productByBlueprint: ReadonlyMap<number, number>,
  labels: ReadonlyMap<number, TypeLabel>,
  filters: readonly TargetFilter[],
): Record<number, number[]> {
  const out: Record<number, number[]> = {};
  for (const [bp, typeId] of productByBlueprint) {
    const label = labels.get(typeId);
    if (label) out[bp] = matchingFilterIds(filters, label);
  }
  return out;
}

export async function buildBlueprintStructure(database: AnyPgDb, blueprintId: number) {
  const chosen = await getBlueprintOutput(blueprintId, database);
  if (!chosen) return null;
  const tree = (await getBlueprintTree(blueprintId, database))?.treeJson ?? [];
  const recipe = { blueprintId, chosen, tree };
  const [labels, context] = await Promise.all([
    recipeLabels(database, [recipe]),
    getBlueprintActivities(collectBlueprintTypeIds(tree, blueprintId), database)
      .then(facts => plannerContext(database, facts)),
  ]);
  return assembleStructure(recipe, labels, context);
}

export async function buildBlueprintSearchIndex(database: AnyPgDb): Promise<BlueprintIndexEntry[]> {
  const rows = await getBlueprintSearchRows(database);
  const byBlueprint = new Map<
    number,
    { name: string; activityId: number; productTypeId: number }
  >();
  for (const r of rows) {
    const existing = byBlueprint.get(r.blueprintTypeId);
    if (!existing || r.activityId < existing.activityId) {
      byBlueprint.set(r.blueprintTypeId, {
        name: r.name,
        activityId: r.activityId,
        productTypeId: r.productTypeId,
      });
    }
  }
  // The stored copy is jsonb, which orders keys by length. The same order here
  // keeps the response bytes, and so its ETag, equal whichever one answers. The
  // id settles products that share a name, since the rows come unordered.
  return [...byBlueprint.entries()]
    .map(([blueprintTypeId, v]) => ({
      name: v.name,
      productTypeId: v.productTypeId,
      blueprintTypeId,
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.blueprintTypeId - b.blueprintTypeId);
}

// Stored rows never include user choices, prices or owner data.
export function readPreparedBlueprint(key: number, database?: AnyPgDb): Promise<BlueprintStructure | undefined>;
export function readPreparedBlueprint(key: 'search', database?: AnyPgDb): Promise<BlueprintIndexEntry[] | undefined>;
export async function readPreparedBlueprint(key: number | 'search', database: AnyPgDb = db) {
  return await readPlannerAsset(database, key) as BlueprintStructure | BlueprintIndexEntry[] | undefined;
}

async function buildBatch(
  tx: AnyPgDb,
  inputs: Omit<Recipe, 'tree'>[],
  context: PlannerContext,
) {
  const trees = await tx.select({ id: blueprintTrees.blueprintTypeId, tree: blueprintTrees.treeJson })
    .from(blueprintTrees).where(inArray(blueprintTrees.blueprintTypeId, inputs.map(input => input.blueprintId)));
  const byId = new Map(trees.map(row => [row.id, row.tree]));
  const recipes = inputs.map(input => ({ ...input, tree: byId.get(input.blueprintId) ?? [] }));
  const labels = await recipeLabels(tx, recipes);
  return recipes.map(recipe => ({
    key: recipe.blueprintId,
    payload: assembleStructure(recipe, labels, context),
  }));
}

/** Called under the ingest lock, on the installed release. The search row
 * marks a complete batch in this transaction. `checkpoint` runs before each
 * step and throws once the caller is out of time. */
export async function prepareBlueprints(tx: AnyPgDb, checkpoint: () => Promise<void> = async () => {}) {
  const store = await beginPlannerAssets(tx);
  if (!store) return false;
  await checkpoint();

  // Share the release's small lookup tables across every batch. Only the
  // large trees, labels and assembled structures need a bounded lifetime.
  const rows = await readResolverInputs(tx);
  const context = await plannerContext(tx, indexBlueprintActivities(rows));
  const inputs = rows.flatMap(row => {
    const chosen = row.published && pickBlueprintOutput(row.activities);
    return chosen ? [{ blueprintId: row.blueprintTypeId, chosen }] : [];
  });
  for (const batch of chunk(inputs, 100)) {
    await checkpoint();
    await store(await buildBatch(tx, batch, context));
  }
  await checkpoint();
  await store([{ key: 'search', payload: await buildBlueprintSearchIndex(tx) }]);
  return true;
}
