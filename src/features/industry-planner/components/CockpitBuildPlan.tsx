'use client';

import { memo, useMemo } from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/components/ui/cn';
import { EmptyState } from '@/components/ui/empty-state';
import { nodeImage } from '@/data/eve-data/type-images';
import { isEfficiencyEligible, tierColumnView, unitPriceMap } from '../build-plan-view';
import { consolidateBuild, scaleTiersToBatched, type ConsolidatedTier } from '../build-consolidate';
import { nodeFrameState, type EfficiencyState } from '../efficiency';
import type { BlueprintStructure, OwnedAssetEntry, OwnedComponentDetail } from '../types';
import { LedgerColumnHead } from './ledger-parts';
import { NodeAdjusters } from './MeAdjuster';
import { NodeCard, type NodeEfficiency } from './NodeCard';
import { useBuildPlan, useMarketData } from './planner-contexts';
import { useSettledHover } from './use-settled-hover';

const COLS_TABLET = ['', 'sm:grid-cols-1', 'sm:grid-cols-2'];
/**
 * Every tier shares the page, as many columns as the tree is deep, down to
 * the narrowest column a card still reads in; a tree deeper than that
 * scrolls sideways instead of crushing its cards.
 */
const COLS_DESKTOP = [
  '',
  'cockpit:grid-cols-[repeat(1,minmax(8rem,1fr))]',
  'cockpit:grid-cols-[repeat(2,minmax(8rem,1fr))]',
  'cockpit:grid-cols-[repeat(3,minmax(8rem,1fr))]',
  'cockpit:grid-cols-[repeat(4,minmax(8rem,1fr))]',
  'cockpit:grid-cols-[repeat(5,minmax(8rem,1fr))]',
  'cockpit:grid-cols-[repeat(6,minmax(8rem,1fr))]',
  'cockpit:grid-cols-[repeat(7,minmax(8rem,1fr))]',
  'cockpit:grid-cols-[repeat(8,minmax(8rem,1fr))]',
];

interface RowHandlers {
  blueprintOf: (typeId: number) => number | undefined;
  /** The research frame of an item whose blueprint can be researched, else undefined. */
  frameFor: (typeId: number) => EfficiencyState | undefined;
  detailFor: (typeId: number) => OwnedComponentDetail | undefined;
  ownedAssetFor: (typeId: number) => OwnedAssetEntry | undefined;
  onOpen: (typeId: number) => void;
  onHover: (typeId: number, entering: boolean) => void;
}

/**
 * One item's card. A deep build shows about two hundred, and every price
 * batch, fee and hover reaches the plan, so a card takes only what it shows
 * and renders again only when that changes.
 */
const PlanCard = memo(function PlanCard({
  typeId,
  name,
  blueprintTypeId,
  frame,
  opens,
  ownedAsset,
  onOpen,
  onHover,
  ...shown
}: {
  typeId: number;
  name: string;
  label: string;
  qty: number;
  value: number | null;
  lit: boolean;
  blueprintTypeId: number | undefined;
  frame: EfficiencyState | undefined;
  detail: OwnedComponentDetail | undefined;
  opens: boolean;
  ownedAsset: OwnedAssetEntry | undefined;
  onOpen: (typeId: number) => void;
  onHover: (typeId: number, entering: boolean) => void;
}) {
  const efficiency: NodeEfficiency | undefined =
    blueprintTypeId !== undefined && frame !== undefined
      ? { state: frame, adjusters: <NodeAdjusters blueprintTypeId={blueprintTypeId} name={name} /> }
      : undefined;
  return (
    <NodeCard
      {...shown}
      typeId={typeId}
      name={name}
      icon={nodeImage(blueprintTypeId, typeId)}
      efficiency={efficiency}
      ownedQty={ownedAsset?.ownedQty}
      heldBy={ownedAsset?.heldBy}
      onOpen={opens ? () => onOpen(typeId) : undefined}
      onHover={(entering) => onHover(typeId, entering)}
    />
  );
});

function TierColumn({
  tier,
  unitPriceOf,
  lit,
  refreshing,
  handlers,
}: {
  tier: ConsolidatedTier;
  unitPriceOf: Map<number, number | null>;
  lit: ReadonlySet<number> | null;
  refreshing: boolean;
  handlers: RowHandlers;
}) {
  const { rows, subtotal } = tierColumnView(tier, { unitPriceOf, lit });
  return (
    <div className="@container min-w-0">
      {/* A narrow column stacks its subtotal under the tier name, so every column's cards start level. */}
      <LedgerColumnHead
        label={`Tier ${tier.depth}`}
        count={tier.items.length}
        total={subtotal}
        pending={refreshing}
        collapseNarrow
      />
      <div className="flex flex-col gap-2">
        {rows.map((row) => (
          <PlanCard
            key={row.item.typeId}
            typeId={row.item.typeId}
            name={row.item.name}
            label={row.item.label}
            opens={row.item.hasChildren}
            qty={row.qty}
            value={row.value}
            lit={row.lit}
            blueprintTypeId={handlers.blueprintOf(row.item.typeId)}
            frame={handlers.frameFor(row.item.typeId)}
            detail={handlers.detailFor(row.item.typeId)}
            ownedAsset={handlers.ownedAssetFor(row.item.typeId)}
            onOpen={handlers.onOpen}
            onHover={handlers.onHover}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * The build by tier. Pointing at a buildable lights it and everything that
 * goes into it; opening one hands it to the component drawer.
 */
export function CockpitBuildPlan({
  structure,
  onOpen,
}: {
  structure: BlueprintStructure;
  /** Must keep its identity, or every card renders again with the plan. */
  onOpen: (typeId: number) => void;
}) {
  const { pricing, refreshing } = useMarketData();
  const {
    ownedMe,
    ownedDetail,
    ownedAssets,
    meOverrides,
    ownedTe,
    teOverrides,
    ledger,
  } = useBuildPlan();
  const { tiers, descendants } = useMemo(() => consolidateBuild(structure), [structure]);
  const [hovered, onHover] = useSettledHover();
  const blueprintOf = (typeId: number) => ledger.builds.get(typeId)?.blueprintTypeId;
  const frameFor = (typeId: number): EfficiencyState | undefined => {
    const bp = blueprintOf(typeId);
    if (!isEfficiencyEligible(bp, structure.buildNodeDisplay[typeId]?.label)) return undefined;
    return nodeFrameState(bp, ownedMe, ownedTe, meOverrides, teOverrides);
  };
  const detailFor = (typeId: number) => {
    const bp = blueprintOf(typeId);
    return bp !== undefined ? ownedDetail?.get(bp) : undefined;
  };
  const ownedAssetFor = (typeId: number): OwnedAssetEntry | undefined => ownedAssets?.get(typeId);
  const batchedTiers = useMemo(() => scaleTiersToBatched(tiers, ledger), [tiers, ledger]);
  const unitPriceOf = useMemo(() => unitPriceMap(pricing), [pricing]);
  const lit = useMemo(
    () => (hovered === null ? null : new Set([hovered, ...(descendants.get(hovered) ?? [])])),
    [hovered, descendants],
  );
  const handlers: RowHandlers = {
    blueprintOf,
    frameFor,
    detailFor,
    ownedAssetFor,
    onOpen,
    onHover,
  };

  if (tiers.length === 0) {
    return (
      <div className="reveal reveal-3">
        <Card>
          <EmptyState>No build breakdown — this blueprint has no resolved inputs yet.</EmptyState>
        </Card>
      </div>
    );
  }

  return (
    <div className="reveal reveal-3">
      <div
        data-chain-lit={lit === null ? undefined : ''}
        className={cn(
          'group/plan grid grid-cols-1 items-start gap-4 cockpit:gap-3 cockpit:overflow-x-auto',
          COLS_TABLET[Math.min(batchedTiers.length, 2)],
          COLS_DESKTOP[Math.min(batchedTiers.length, 8)],
        )}
      >
        {batchedTiers.map((tier) => (
          <TierColumn
            key={tier.depth}
            tier={tier}
            unitPriceOf={unitPriceOf}
            lit={lit}
            refreshing={refreshing}
            handlers={handlers}
          />
        ))}
      </div>
    </div>
  );
}
