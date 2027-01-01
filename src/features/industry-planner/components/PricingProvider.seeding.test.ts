import type { ReactElement, ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { MarketHistoryInputs } from '@/data/market-history/types';
import { settle } from '@/lib/__tests__/hook-runtime';
import { assemblePricing } from '../build-pricing';
import type { BlueprintStructure, OwnedBlueprintMeEntry, TypeAdjustedPrice } from '../types';
import type { BuildPlanValue, BuildSetupValue, MarketDataValue, SelectedLocation } from './planner-contexts';

const h = vi.hoisted(() => ({
  /** What each promise the provider was handed resolves to, once it has. */
  resolved: new Map<PromiseLike<unknown>, unknown>(),
  costBasis: ['marginal', () => {}] as const,
  writes: { applyBuildSystem: async () => ({ status: 'failed' as const }), failureSystemId: null, retryLocation: () => {}, retry: 0, reactionPending: false },
  // A profile that runs the plates in system 7, whose index is known; the product's own system is never read.
  componentFees: {
    sources: {
      siteOf: () => ({ systemId: 7, facilityTaxPct: 1, costBonusPct: 4 }),
      costIndexOf: (systemId: number) => (systemId === 7 ? 0.1 : null),
    },
    failed: false,
    pending: false,
  },
  onPrices: null as ((rows: Map<number, { typeId: number; bestSell: number }>) => void) | null,
  onHistory: null as ((rows: Map<number, MarketHistoryInputs>) => void) | null,
  /** What the account's owned-blueprints read has landed; null while it has not. */
  ownedBlueprints: null as OwnedBlueprintMeEntry[] | null,
  /** The provider's build-location setter, as the location writes are handed it. */
  setLocation: null as ((location: SelectedLocation | null) => void) | null,
}));
const rt = await vi.hoisted(async () =>
  (await import('@/lib/__tests__/hook-runtime')).createHookRuntime({ memoizeCallbacks: true }),
);

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  ...rt.react,
  use: (promise: PromiseLike<unknown>) => h.resolved.get(promise),
}));
vi.mock('@/components/PreferencesProvider', () => ({ usePreference: () => h.costBasis }));
vi.mock('@/components/ui/loading-toast', () => ({ useLoadingToast: () => undefined }));
vi.mock('@/data/market-prices/use-refresh-on-view', () => ({
  useRefreshOnView: (_ids: number[], options: { onBatch: typeof h.onPrices }) => {
    h.onPrices = options.onBatch;
    return { refreshing: false, prices: new Map() };
  },
}));
vi.mock('@/data/market-history/use-refresh-on-view', () => ({
  useRefreshHistoryOnView: (_ids: number[], options: { onResult: typeof h.onHistory }) => {
    h.onHistory = options.onResult;
  },
}));
vi.mock('@/components/use-live-dataset', () => ({
  // The owned-blueprints read answers once the test lands it; the assets read never does.
  useLiveDataset: (read: { endpoint: { path: string } }) => ({
    response:
      read.endpoint.path === '/api/industry/owned-blueprints' && h.ownedBlueprints
        ? { blueprints: h.ownedBlueprints, refreshing: false }
        : null,
    now: 0,
    loading: false,
    failed: false,
    retry: () => {},
  }),
}));
vi.mock('../use-available-structures', () => ({ useAvailableStructures: () => null }));
vi.mock('./use-planner-location-writes', () => ({
  usePlannerLocationWrites: (_structure: unknown, setLocation: (location: SelectedLocation | null) => void) => {
    h.setLocation = setLocation;
    return h.writes;
  },
}));
vi.mock('./use-component-fee-sources', () => ({ useComponentFeeSources: () => h.componentFees }));
vi.mock('./use-planner-profile', () => ({
  useProfileFactors: (_structure: unknown, location: { structureFactors: unknown }) => ({
    profiles: [],
    profilesFailed: false,
    refreshProfiles: () => {},
    profile: null,
    setProfileId: () => {},
    plan: null,
    locationPending: false,
    locationFailed: false,
    structureFactors: location.structureFactors,
    skillTimeFactors: null,
  }),
}));

import { PricingProvider } from './PricingProvider';

// A widget from 5 plates a run; the plates take 7 Tritanium a run and come 10 to a run.
const STRUCTURE: BlueprintStructure = {
  blueprintTypeId: 1000,
  activityId: 1,
  product: { typeId: 999, name: 'Widget', quantityPerRun: 1, renderable: false },
  tree: [
    {
      typeId: 500,
      quantity: 5,
      producedBy: { blueprintTypeId: 1500, quantityPerRun: 10, runsNeeded: 0.5 },
      inputs: [{ typeId: 34, quantity: 7, inputs: [] }],
    },
  ],
  buildTree: [
    { typeId: 999, quantity: 1, inputs: [{ typeId: 500, quantity: 5, inputs: [{ typeId: 34, quantity: 7, inputs: [] }] }] },
  ],
  buildNodeDisplay: {},
  rootHeight: 2,
  materialCategory: {},
  materialCategories: [],
  materialNames: {},
  topJobSeconds: null,
  nodeJobSeconds: {},
  nodeActivityByBlueprint: { 1500: 1 },
  nodeFilterIds: {},
  nodeTimeSkills: {},
};

type ProviderTree = ReactElement<{
  marketData: MarketDataValue;
  buildSetup: BuildSetupValue;
  buildPlan: BuildPlanValue;
  children: ReactNode[];
}>;
type SeederElement = ReactElement<{ promise: Promise<unknown> }, (props: { promise: Promise<unknown> }) => null>;

/** One provider render, then each seeder whose promise has resolved, as React draws them inside their Suspense. */
function renderProvider(props: Parameters<typeof PricingProvider>[0]): ProviderTree {
  const tree = rt.render(PricingProvider, props) as ProviderTree;
  for (const boundary of tree.props.children.slice(1) as ReactElement<{ children: SeederElement }>[]) {
    const seeder = boundary.props.children;
    if (h.resolved.has(seeder.props.promise)) seeder.type(seeder.props);
  }
  return tree;
}

afterEach(() => {
  rt.unmount();
  h.resolved.clear();
  h.onPrices = null;
  h.ownedBlueprints = null;
  h.onHistory = null;
  h.setLocation = null;
});

const SEEDED_PRICES: TypeAdjustedPrice[] = [
  { typeId: 34, adjustedPrice: 5 },
  { typeId: 500, adjustedPrice: 40 },
];

/** The provider seeded with a priced build, and the adjusted-price read it is waiting on. */
async function seededProps(adjustedPricesPromise: Promise<TypeAdjustedPrice[]>) {
  const pricingPromise = Promise.resolve(assemblePricing(STRUCTURE, () => undefined, { basis: 'marginal' }));
  const historyPromise = new Promise<never[]>(() => undefined);
  h.resolved.set(pricingPromise, await pricingPromise);
  return { structure: STRUCTURE, pricingPromise, historyPromise, adjustedPricesPromise, children: null };
}

/** Renders until the streamed seeds and effects have landed. */
async function renderSettled(props: Parameters<typeof PricingProvider>[0]): Promise<ProviderTree> {
  renderProvider(props);
  await settle();
  renderProvider(props);
  await settle();
  return renderProvider(props);
}

test('a live price arriving before a failed snapshot stays visible, and updates on the same render', async () => {
  const props = { ...await seededProps(Promise.resolve(SEEDED_PRICES)), pricingPromise: Promise.resolve(null) };
  renderProvider(props);
  h.onPrices!(new Map([[999, { typeId: 999, bestSell: 30 }]]));
  expect(renderProvider(props).props.marketData.pricing?.product.bestSell).toBe(30);
  h.resolved.set(props.pricingPromise, null);
  const settled = (await renderSettled(props)).props.marketData;
  expect(settled.seeded).toBe(true);
  expect(settled.pricing?.product.bestSell).toBe(30);
  h.onPrices!(new Map([[999, { typeId: 999, bestSell: 50 }]]));
  expect(renderProvider(props).props.marketData.pricing?.product.bestSell).toBe(50);
});

test('a reopened planner keeps the last product quote when only a material refresh succeeds', async () => {
  const props = { ...await seededProps(Promise.resolve(SEEDED_PRICES)), pricingPromise: Promise.resolve(null) };
  h.resolved.set(props.pricingPromise, null);
  await renderSettled(props);
  h.onPrices!(new Map([[999, { typeId: 999, bestSell: 30 }]]));
  expect(renderProvider(props).props.marketData.pricing?.product.bestSell).toBe(30);
  rt.hide();
  expect(renderProvider(props).props.marketData.pricing?.product.bestSell).toBe(30);
  h.onPrices!(new Map([[34, { typeId: 34, bestSell: 5 }]]));
  const pricing = renderProvider(props).props.marketData.pricing;
  expect(pricing?.rows.find(row => row.typeId === 34)?.bestSell).toBe(5);
  expect(pricing?.product.bestSell).toBe(30);
});

test.each(['live', 'seed'])('keeps the latest history when %s arrives first', async (first) => {
  const props = await seededProps(Promise.resolve(SEEDED_PRICES));
  const seed = { typeId: 999, latestDate: '2026-12-22', volumeCv: null, priceVolatility: null, daysCovered: 2, averageDailyVolume: [] };
  const live = { ...seed, daysCovered: 7 };
  await renderSettled(props);
  if (first === 'live') h.onHistory!(new Map([[999, live]]));
  h.resolved.set(props.historyPromise, [seed, { ...seed, typeId: 500 }]);
  await renderSettled(props);
  if (first === 'seed') h.onHistory!(new Map([[999, live]]));

  const { marketHistory } = (await renderSettled(props)).props.marketData;
  expect(marketHistory.get(999)).toEqual(live);
  expect(marketHistory.get(500)).toEqual({ ...seed, typeId: 500 });

  // A same-route refresh can replace the promise without remounting.
  const replacement = { ...seed, typeId: 500, daysCovered: 4 };
  const historyPromise = Promise.resolve([seed, replacement]);
  h.resolved.set(historyPromise, await historyPromise);
  const refreshed = (await renderSettled({ ...props, historyPromise })).props.marketData.marketHistory;
  expect(refreshed.get(500)).toEqual(replacement);
  expect(refreshed.get(999)).toEqual(live);
});

test('the build is charged on the seeded adjusted prices before any system cost index is read', async () => {
  const pricingPromise = Promise.resolve(assemblePricing(STRUCTURE, () => undefined, { basis: 'marginal' }));
  const historyPromise = new Promise<never[]>(() => undefined);
  const adjustedPricesPromise = Promise.resolve<TypeAdjustedPrice[]>([
    { typeId: 34, adjustedPrice: 5 },
    { typeId: 500, adjustedPrice: 40 },
  ]);
  const props = { structure: STRUCTURE, pricingPromise, historyPromise, adjustedPricesPromise, children: null };
  h.resolved.set(pricingPromise, await pricingPromise);

  renderProvider(props);
  await settle();
  renderProvider(props);
  await settle();
  let tree = renderProvider(props);
  // Priced, and the plates' system index is known, but the prices to value the fee on are still streaming.
  expect(tree.props.marketData.pricing).not.toBeNull();
  expect(tree.props.marketData.pricing!.net).toBeNull();
  expect(tree.props.buildSetup.location).toBeNull();
  expect(tree.props.buildSetup.feesPending).toBe(true);

  h.resolved.set(adjustedPricesPromise, await adjustedPricesPromise);
  renderProvider(props);
  await settle();
  renderProvider(props);
  await settle();
  tree = renderProvider(props);
  const net = tree.props.marketData.pricing!.net!;
  // Half a run of plates: 3.5 Tritanium at 5 is 17.5; at 10% less 4%, 1% tax and 4% SCC.
  expect(tree.props.buildSetup.location).toBeNull();
  expect(tree.props.buildSetup.feesPending).toBe(false);
  expect(net.componentJobs!.jobs[0]!.fee).toMatchObject({ estimatedItemValue: 17.5, missingAdjustedPriceTypeIds: [] });
  expect(net.componentJobs!.total).toBeCloseTo(1.68 + 0.175 + 0.7, 9);
  // The widget's own job is valued on the plates too, and waits only on its system's index.
  expect(net.jobFee).toMatchObject({ estimatedItemValue: 200, missingAdjustedPriceTypeIds: [], jobGrossCost: null });
});

test('owned blueprint maps stay null until their read lands, then the TE read gives the build its time', async () => {
  const props = {
    structure: { ...STRUCTURE, topJobSeconds: 1_000 },
    pricingPromise: new Promise<null>(() => undefined),
    historyPromise: new Promise<never[]>(() => undefined),
    adjustedPricesPromise: new Promise<never[]>(() => undefined),
    children: null,
  };

  let plan = renderProvider(props).props.buildPlan;
  // Not read yet is not the same as owning none: every map is null, not empty.
  expect([plan.ownedMe, plan.ownedTe, plan.ownedDetail]).toEqual([null, null, null]);
  expect(plan.buildTimes.topTe).toBe(0);

  h.ownedBlueprints = [
    { blueprintTypeId: 1000, me: 10, te: 20, ownerType: 'character', ownerName: 'Builder', locationName: 'Jita IV', locationFlag: 'Hangar', containerName: null },
  ];
  await settle();
  plan = renderProvider(props).props.buildPlan;
  expect(plan.ownedMe).toEqual(new Map([[1000, 10]]));
  expect(plan.ownedTe).toEqual(new Map([[1000, 20]]));
  expect(plan.ownedDetail?.get(1000)).toMatchObject({ te: 20, ownerName: 'Builder' });
  expect(plan.buildTimes.topTe).toBe(20);
});

test('a build-system index read before the adjusted prices stream in holds net back until they land', async () => {
  const adjustedPricesPromise = Promise.resolve(SEEDED_PRICES);
  const props = await seededProps(adjustedPricesPromise);

  await renderSettled(props);
  h.setLocation!({ systemId: 30000142, systemName: 'Jita', security: 0.9, costIndices: { manufacturing: 0.05, reaction: null } });
  let tree = await renderSettled(props);
  // The build system's index is in, but every item would be valued at zero: no net, and the fees read as pending.
  expect(tree.props.buildSetup.location).toMatchObject({ systemId: 30000142 });
  expect(tree.props.marketData.pricing).not.toBeNull();
  expect(tree.props.marketData.pricing!.net).toBeNull();
  expect(tree.props.buildSetup.feesPending).toBe(true);

  h.resolved.set(adjustedPricesPromise, await adjustedPricesPromise);
  tree = await renderSettled(props);
  const net = tree.props.marketData.pricing!.net!;
  expect(net).not.toBeNull();
  expect(tree.props.buildSetup.feesPending).toBe(false);
  expect(net.systemCostIndex).toBe(0.05);
  expect(net.jobFee).toMatchObject({ estimatedItemValue: 200, missingAdjustedPriceTypeIds: [] });
  expect(net.jobFee.jobGrossCost).toBeCloseTo(10, 9);
  expect(net.componentJobs!.jobs[0]!.fee.missingAdjustedPriceTypeIds).toEqual([]);
});

test('a failed adjusted-price read prices the fees as partial, not pending', async () => {
  // A failed server read resolves to no prices: the fees show what they could not value, with no retry.
  const adjustedPricesPromise = Promise.resolve<TypeAdjustedPrice[]>([]);
  const props = await seededProps(adjustedPricesPromise);
  h.resolved.set(adjustedPricesPromise, await adjustedPricesPromise);

  const tree = await renderSettled(props);
  const net = tree.props.marketData.pricing!.net!;
  expect(tree.props.buildSetup.feesPending).toBe(false);
  expect(tree.props.buildSetup.locationFailed).toBe(false);
  expect(net.componentJobs!.jobs[0]!.fee.missingAdjustedPriceTypeIds).toEqual([34]);
  expect(net.jobFee.missingAdjustedPriceTypeIds).toEqual([500]);
});
