'use client';

import { useCallback, useMemo, useState, type ComponentProps } from 'react';
import { buildQuantities } from '../build-tree';
import { PricingProvider } from './PricingProvider';
import type { BlueprintStructure } from '../types';
import { CockpitBuildPlan } from './CockpitBuildPlan';
import { CockpitRawLedger } from './CockpitRawLedger';
import { ComponentDrawer } from './ComponentDrawer';
import { useMarketData } from './planner-contexts';
import { PlannerRail } from './PlannerRail';

type BodyView = 'build' | 'ledger';

function RawLedgerView({ structure }: { structure: BlueprintStructure }) {
  const { pricing, refreshing } = useMarketData();
  return <CockpitRawLedger pricing={pricing} structure={structure} refreshing={refreshing} />;
}

/** The blueprint and its numbers on a rail; beside it the build, or its raw ledger. */
function PlannerBody({ structure }: { structure: BlueprintStructure }) {
  const [view, setView] = useState<BodyView>('build');
  // The component jobs opened in the drawer, the shown one last.
  const [drawer, setDrawer] = useState<number[]>([]);
  const openDrawer = useCallback((typeId: number) => setDrawer([typeId]), []);
  const toggleLedger = () => setView(shown => shown === 'ledger' ? 'build' : 'ledger');
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-8">
      <PlannerRail structure={structure} ledgerShown={view === 'ledger'} onToggleLedger={toggleLedger} />
      <div className="flex min-w-0 flex-col">
        <div>
          {view === 'ledger'
            ? <RawLedgerView structure={structure} />
            : <CockpitBuildPlan structure={structure} onOpen={openDrawer} />}
        </div>
      </div>
      <ComponentDrawer structure={structure} stack={drawer} onStackChange={setDrawer} />
    </div>
  );
}

export function CockpitPlanner({ structure, ...reads }: {
  structure: Omit<BlueprintStructure, 'buildTree'>;
} & Omit<ComponentProps<typeof PricingProvider>, 'structure' | 'children'>) {
  const full = useMemo(() => ({
    ...structure,
    buildTree: buildQuantities(structure.tree, structure.product),
  }), [structure]);
  return (
    <PricingProvider structure={full} {...reads}>
      <PlannerBody structure={full} />
    </PricingProvider>
  );
}
