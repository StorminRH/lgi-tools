'use client';

import {
  Suspense,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { useRefreshOnView, type RefreshedPrice } from '@/data/market-prices/use-refresh-on-view';
import { useRefreshHistoryOnView } from '@/data/market-history/use-refresh-on-view';
import type { MarketHistoryInputs } from '@/data/market-history/types';
import type { AdjustedPriceOf } from '@/data/industry-math/fees';
import { computeMarketScore } from '@/data/industry-math/market-score';
import { useLoadingToast } from '@/components/ui/loading-toast';
import { usePreference } from '@/components/PreferencesProvider';
import { useLiveDataset } from '@/components/use-live-dataset';
import { idsKey } from '@/lib/array';
import { industryCostBasis, type CostBasis } from '@/lib/preferences';
import {
  collectBlueprintTypeIds,
  computeBatchLedger,
  type BatchLedger,
  type MeOptions,
} from '../build-batch';
import { clampMe, clampTe, effectiveEfficiencyOf, resetOverride, setOverride } from '../efficiency';
import type { MarginMode } from '../cockpit-margin';
import type { NetMode } from '../multibuy';

import { computeBuildTimes, type BuildTimes } from '../build-time';
import {
  ownedAssetsEndpoint,
  ownedBlueprintsEndpoint,
} from '../api-contract';
import { createPlannerIndexReader } from './read-cost-indices';
import { useComponentFeeSources } from './use-component-fee-sources';
import { useProfileFactors } from './use-planner-profile';
import type { ProfilePlan } from '../profiles/profile-plan';
import { usePlannerLocationWrites } from './use-planner-location-writes';
import { NO_SKILL_FACTORS, type SkillTimeFactors } from '../skill-time';
import { useAvailableStructures } from '../use-available-structures';
import { typeNamer } from '../type-name';
import { toMarketScoreInputs } from '../market-score-inputs';
import { assemblePricing, pricedTypeIds } from '../build-pricing';
import { mapOwnedBlueprints, type OwnedBlueprintMaps } from '../owned-blueprint-maps';
import { capturePriceSeed, priceLookup } from '../price-snapshot';
import {
  buildSelectionVacatesReaction,
  isReactionNetAvailable,
  selectReactionLocation,
  type ReactionLocationSnapshot,
} from '../selection-policy';
import {
  composeFeeInputs,
  structureFactorsFor,
  type StructureFactors,
} from '../structure-factors';
import type {
  AvailableStructure,
  BlueprintPricing,
  BlueprintStructure,
  JobSystemRef,
  OwnedAssetEntry,
  TypeAdjustedPrice,
} from '../types';
import {
  PlannerContextProviders,
  type BuildPlanValue,
  type BuildSetupValue,
  type MarketDataValue,
  type PlannerConfigValue,
  type SelectedLocation,
} from './planner-contexts';

/**
 * Hands a server read's value to the planner once it streams in. It renders
 * inside its own Suspense, so each read lands on its own; `onSeed` must keep
 * its identity, or the value is seeded again on every render.
 */
function PromiseSeeder<T>({ promise, onSeed }: { promise: Promise<T>; onSeed: (value: T) => void }) {
  const resolved = use(promise);
  useEffect(() => {
    onSeed(resolved);
  }, [resolved, onSeed]);
  return null;
}

function useOverrideSetters(
  setOverrides: Dispatch<SetStateAction<Map<number, number>>>,
  clamp: (n: number) => number,
) {
  const set = useCallback(
    (blueprintTypeId: number, value: number) => {
      setOverrides((prev) => setOverride(prev, blueprintTypeId, value, clamp));
    },
    [setOverrides, clamp],
  );
  const reset = useCallback(
    (blueprintTypeId: number) => {
      setOverrides((prev) => resetOverride(prev, blueprintTypeId));
    },
    [setOverrides],
  );
  return { set, reset };
}

function usePlannerPrefs() {
  const [runs, setRunsState] = useState(1);
  const [costBasis, setCostBasis] = usePreference(industryCostBasis);
  const [marginMode, setMarginMode] = useState<MarginMode>('net');
  const [multibuyMode, setMultibuyMode] = useState<NetMode>('Remaining');
  const [multibuyUncheckedTiers, setMultibuyUncheckedTiersState] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const setMultibuyUncheckedTiers = useCallback((tiers: ReadonlySet<number>) => {
    setMultibuyUncheckedTiersState(new Set(tiers));
  }, []);
  const setRuns = useCallback((n: number) => {
    setRunsState(Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1);
  }, []);
  return useMemo<PlannerConfigValue>(() => ({
    costBasis, marginMode, multibuyMode, multibuyUncheckedTiers, runs,
    setCostBasis, setMarginMode, setMultibuyMode, setMultibuyUncheckedTiers, setRuns,
  }), [
    costBasis, marginMode, multibuyMode, multibuyUncheckedTiers, runs,
    setCostBasis, setMarginMode, setMultibuyMode, setMultibuyUncheckedTiers, setRuns,
  ]);
}

function usePlannerLocationState(structure: BlueprintStructure) {
  const [location, setLocationState] = useState<SelectedLocation | null>(null);
  const availableStructures = useAvailableStructures();
  const [selectedStructure, setSelectedStructureState] = useState<AvailableStructure | null>(null);
  const [reactionStructure, setReactionStructure] = useState<AvailableStructure | null>(null);
  const [reactionSystem, setReactionSystem] = useState<JobSystemRef | null>(null);
  const [fetchedReactionLocation, setFetchedReactionLocation] =
    useState<ReactionLocationSnapshot | null>(null);
  const reactionSecurity = reactionSystem?.security ?? null;
  const reactionLocation = selectReactionLocation({
    activityId: structure.activityId,
    blueprintTypeId: structure.blueprintTypeId,
    reactionSystemId: reactionSystem?.systemId ?? null,
    fetched: fetchedReactionLocation,
  });
  const setSelectedStructure = useCallback(
    (next: AvailableStructure | null) => {
      setSelectedStructureState(next);
      if (buildSelectionVacatesReaction(next, reactionStructure)) {
        setReactionStructure(null);
        setReactionSystem(null);
      }
    },
    [reactionStructure],
  );
  const structureFactors = useMemo<StructureFactors>(
    () =>
      structureFactorsFor({
        selectedStructure,
        locationSecurity: location?.security ?? null,
        reactionStructure,
        reactionSecurity,
        nodeActivityByBlueprint: structure.nodeActivityByBlueprint,
        nodeFilterIds: structure.nodeFilterIds,
        topBlueprintTypeId: structure.blueprintTypeId,
      }),
    [
      selectedStructure,
      location?.security,
      reactionStructure,
      reactionSecurity,
      structure.nodeActivityByBlueprint,
      structure.nodeFilterIds,
      structure.blueprintTypeId,
    ],
  );
  return {
    availableStructures,
    location,
    reactionLocation,
    reactionStructure,
    reactionSystem,
    selectedStructure,
    setFetchedReactionLocation,
    setLocation: setLocationState,
    setReactionStructure,
    setReactionSystem,
    setSelectedStructure,
    structureFactors,
  };
}

/** What the pilot owns of this build, streamed in as the hangars sync: null until the first read lands. */
function usePlannerOwnedResources(structure: BlueprintStructure) {
  const toRefresh = useMemo(() => pricedTypeIds(structure), [structure]);
  const ownedBlueprintTypeIds = useMemo(
    () => collectBlueprintTypeIds(structure.tree, structure.blueprintTypeId),
    [structure],
  );
  const blueprints = useLiveDataset({
    endpoint: ownedBlueprintsEndpoint,
    body: { blueprintTypeIds: ownedBlueprintTypeIds },
    key: idsKey(ownedBlueprintTypeIds),
  });
  // Null until a read lands, which efficiency readers tell apart from an empty map.
  const owned = useMemo<OwnedBlueprintMaps | null>(
    () => (blueprints.response === null ? null : mapOwnedBlueprints(blueprints.response.blueprints)),
    [blueprints.response],
  );
  const assets = useLiveDataset({ endpoint: ownedAssetsEndpoint, body: { typeIds: toRefresh }, key: idsKey(toRefresh) });
  const ownedAssets = useMemo<Map<number, OwnedAssetEntry> | null>(
    () => (assets.response === null ? null : new Map(assets.response.assets.map((asset) => [asset.typeId, asset]))),
    [assets.response],
  );
  return {
    ownedAssets,
    ownedDetail: owned?.ownedDetail ?? null,
    ownedMe: owned?.ownedMe ?? null,
    ownedTe: owned?.ownedTe ?? null,
    toRefresh,
  };
}

interface PricingInputs {
  readonly toRefresh: number[];
  readonly costBasis: CostBasis;
  readonly ledger: BatchLedger;
  readonly ledgerMeOpts: MeOptions;
  readonly location: SelectedLocation | null;
  readonly reactionLocation: ReactionLocationSnapshot | null;
  readonly reactionStructure: AvailableStructure | null;
  readonly runs: number;
  readonly selectedStructure: AvailableStructure | null;
  readonly structureFactors: StructureFactors;
}

/**
 * The blueprint's adjusted prices, which every job's fee is valued on, once
 * the page's read has streamed in. Null until then.
 */
function useSeededAdjustedPrices() {
  const [adjustedPrices, setAdjustedPrices] = useState<ReadonlyMap<number, number> | null>(null);
  const seedAdjustedPrices = useCallback((prices: TypeAdjustedPrice[]) => {
    setAdjustedPrices(new Map(prices.map((price) => [price.typeId, price.adjustedPrice])));
  }, []);
  const adjustedPriceOf = useCallback<AdjustedPriceOf>(
    (typeId) => adjustedPrices?.get(typeId) ?? null,
    [adjustedPrices],
  );
  return { adjustedPriceOf, adjustedPricesPending: adjustedPrices === null, seedAdjustedPrices };
}

// A reactivated planner checks expired quotes again. Keep the last quote
// for each type until its replacement arrives, even if a batch fails.
function usePlannerPrices(typeIds: number[]) {
  const [prices, setPrices] = useState(() => new Map<number, RefreshedPrice>());
  const { refreshing } = useRefreshOnView(typeIds, {
    enabled: true,
    onBatch(batch) {
      setPrices(previous => previous.size === 0 ? batch : new Map([...previous, ...batch]));
    },
  });
  return { prices, refreshing };
}

function usePriceClock(
  structure: BlueprintStructure,
  inputs: PricingInputs,
  plan: ProfilePlan | null,
  locationRead: { refreshKey: number; failed: boolean },
  readIndices: ReturnType<typeof createPlannerIndexReader>,
) {
  // Pricing owns the per-job fee sources for the profile installing the build.
  const componentFees = useComponentFeeSources(structure, plan, locationRead.refreshKey, readIndices);
  const { adjustedPriceOf, adjustedPricesPending, seedAdjustedPrices } = useSeededAdjustedPrices();
  const [initial, setInitial] = useState<ReturnType<typeof capturePriceSeed>>();
  const seed = useCallback((value: BlueprintPricing | null) => {
    setInitial(current => capturePriceSeed(current, value));
  }, []);
  const { prices, refreshing } = usePlannerPrices(inputs.toRefresh);
  useLoadingToast(refreshing);
  const { location, reactionLocation, selectedStructure, reactionStructure, structureFactors,
    runs, ledgerMeOpts, ledger, costBasis } = inputs;
  const components = componentFees.sources;
  const pricing = useMemo(() => {
    // Live prices alone may cover only some inputs, and a missing one would count as free.
    if (initial === undefined || (initial === null && prices.size === 0)) return null;
    // Until adjusted prices land, a fee would treat every input as free.
    const fee = adjustedPricesPending ? undefined : composeFeeInputs({
      adjustedPriceOf,
      location,
      reactionLocation,
      buildStructure: selectedStructure,
      reactionStructure,
      structureCostBonusPct: structureFactors.structureCostBonusPct,
      components: components ?? undefined,
    });
    return assemblePricing(structure, priceLookup(initial, prices), {
      runs,
      fee,
      meOf: ledgerMeOpts.meOf,
      structureMeFactorOf: ledgerMeOpts.structureMeFactorOf,
      basis: costBasis,
      ledger,
    });
  }, [initial, prices, structure, adjustedPricesPending, adjustedPriceOf, location, reactionLocation,
    selectedStructure, reactionStructure, structureFactors, components, runs, ledgerMeOpts, costBasis, ledger]);
  return {
    refreshing,
    pricing,
    seed,
    seedAdjustedPrices,
    seeded: initial !== undefined,
    locationFailed: locationRead.failed || componentFees.failed,
    // Fees wait on the job systems' indices and on the prices they are valued on.
    componentFeesPending: componentFees.pending || adjustedPricesPending,
  };
}

function useMarketRefresh(
  structure: BlueprintStructure,
  pricing: BlueprintPricing | null,
  runs: number,
) {
  const [historySeed, seedHistory] = useState<MarketHistoryInputs[]>([]);
  const [liveHistory, setLiveHistory] = useState<Map<number, MarketHistoryInputs>>(
    () => new Map(),
  );
  // A same-route refresh replaces the streamed snapshot. Live results
  // still take precedence for the products they actually returned.
  const marketHistory = useMemo(() => {
    const combined = new Map(historySeed.map(item => [item.typeId, item]));
    for (const [id, item] of liveHistory) combined.set(id, item);
    return combined;
  }, [historySeed, liveHistory]);
  const onHistoryResult = useCallback((map: Map<number, MarketHistoryInputs>) => {
    setLiveHistory(prev => new Map([...prev, ...map]));
  }, []);
  useRefreshHistoryOnView([structure.product.typeId], {
    enabled: true,
    onResult: onHistoryResult,
  });
  const marketScore = useMemo(
    () =>
      computeMarketScore(
        toMarketScoreInputs({
          outputUnits: structure.product.quantityPerRun * runs,
          history: marketHistory.get(structure.product.typeId) ?? null,
          buyDepth: pricing?.product.buyDepth ?? null,
          sellDepth: pricing?.product.sellDepth ?? null,
        }),
      ),
    [structure, runs, marketHistory, pricing],
  );
  return { marketHistory, marketScore, seedHistory };
}

function usePlannerLedger(
  structure: BlueprintStructure,
  runs: number,
  ownedMe: Map<number, number> | null,
  ownedTe: Map<number, number> | null,
  structureFactors: StructureFactors,
  skillTimeFactors: SkillTimeFactors,
) {
  const [meOverrides, setMeOverrides] = useState<Map<number, number>>(() => new Map());
  const [teOverrides, setTeOverrides] = useState<Map<number, number>>(() => new Map());
  const { set: setMeOverride, reset: resetMeOverride } = useOverrideSetters(setMeOverrides, clampMe);
  const { set: setTeOverride, reset: resetTeOverride } = useOverrideSetters(setTeOverrides, clampTe);
  const ledgerMeOpts = useMemo<MeOptions>(
    () => ({
      meOf: effectiveEfficiencyOf(ownedMe, meOverrides),
      topBlueprintTypeId: structure.blueprintTypeId,
      structureMeFactorOf: structureFactors.structureMeFactorOf,
    }),
    [structure.blueprintTypeId, ownedMe, meOverrides, structureFactors],
  );
  const ledger = useMemo<BatchLedger>(
    () => computeBatchLedger(structure.tree, runs, ledgerMeOpts),
    [structure.tree, runs, ledgerMeOpts],
  );
  const buildTimes = useMemo<BuildTimes>(
    () =>
      computeBuildTimes({
        topBlueprintTypeId: structure.blueprintTypeId,
        topProductTypeId: structure.product.typeId,
        topJobSeconds: structure.topJobSeconds,
        nodeJobSeconds: structure.nodeJobSeconds,
        runs,
        builds: ledger.builds,
        teOf: effectiveEfficiencyOf(ownedTe, teOverrides),
        nameOf: typeNamer(structure),
        structureTeFactorOf: structureFactors.structureTeFactorOf,
        skillTimeFactorOf: skillTimeFactors.skillTimeFactorOf,
      }),
    [structure, runs, ledger, ownedTe, teOverrides, structureFactors, skillTimeFactors],
  );
  return {
    buildTimes,
    ledger,
    ledgerMeOpts,
    meOverrides,
    resetMeOverride,
    resetTeOverride,
    setMeOverride,
    setTeOverride,
    skillTimeFactors,
    teOverrides,
  };
}

function usePricedBuild(structure: BlueprintStructure) {
  const prefs = usePlannerPrefs();
  const [readIndices] = useState(createPlannerIndexReader);
  const locationState = usePlannerLocationState(structure);
  const locationWrites = usePlannerLocationWrites(
    structure,
    locationState.setLocation,
    locationState.reactionSystem?.systemId ?? null,
    locationState.setFetchedReactionLocation,
    locationState.reactionLocation,
    readIndices,
  );
  // Under a profile each job takes its own facility's bonus and character; with none, the build is baseline.
  const profile = useProfileFactors(structure, {
    ...locationState,
    applyBuildSystem: locationWrites.applyBuildSystem,
    locationRefreshKey: locationWrites.retry,
    failureSystemId: locationWrites.failureSystemId,
  });
  const { structureFactors } = profile;
  const owned = usePlannerOwnedResources(structure);
  const ledger = usePlannerLedger(
    structure,
    prefs.runs,
    owned.ownedMe,
    owned.ownedTe,
    structureFactors,
    profile.skillTimeFactors ?? NO_SKILL_FACTORS,
  );
  const clock = usePriceClock(structure, {
    toRefresh: owned.toRefresh,
    costBasis: prefs.costBasis,
    ledger: ledger.ledger,
    ledgerMeOpts: ledger.ledgerMeOpts,
    location: locationState.location,
    reactionLocation: locationState.reactionLocation,
    reactionStructure: locationState.reactionStructure,
    runs: prefs.runs,
    selectedStructure: locationState.selectedStructure,
    structureFactors,
  }, profile.plan, { refreshKey: locationWrites.retry, failed: profile.locationFailed }, readIndices);
  const market = useMarketRefresh(structure, clock.pricing, prefs.runs);
  const reactionNetAvailable = isReactionNetAvailable({
    activityId: structure.activityId,
    reactionLocation: locationState.reactionLocation,
    buildStructure: locationState.selectedStructure,
    hasBuildLocation: locationState.location !== null,
  });
  return {
    prefs, locationState, locationWrites, profile, structureFactors, owned,
    ledger, clock, market, reactionNetAvailable,
  };
}

export function PricingProvider({
  structure,
  pricingPromise,
  historyPromise,
  adjustedPricesPromise,
  children,
}: {
  structure: BlueprintStructure;
  pricingPromise: Promise<BlueprintPricing | null>;
  historyPromise: Promise<MarketHistoryInputs[]>;
  /** Must not reject: a failed read resolves to no prices. */
  adjustedPricesPromise: Promise<TypeAdjustedPrice[]>;
  children: ReactNode;
}) {
  const {
    prefs, locationState, locationWrites, profile, structureFactors, owned,
    ledger, clock, market, reactionNetAvailable,
  } = usePricedBuild(structure);
  const marketDataValue = useMemo<MarketDataValue>(
    () => ({
      pricing: clock.pricing,
      seeded: clock.seeded,
      refreshing: clock.refreshing,
      marketHistory: market.marketHistory,
      marketScore: market.marketScore,
    }),
    [clock.pricing, clock.seeded, clock.refreshing, market.marketHistory, market.marketScore],
  );
  const buildSetupValue = useMemo<BuildSetupValue>(
    () => ({
      location: locationState.location,
      reactionSystem: locationState.reactionSystem,
      structureFactors,
      reactionNetAvailable,
      profiles: profile.profiles,
      profilesFailed: profile.profilesFailed,
      refreshProfiles: profile.refreshProfiles,
      locationFailed: clock.locationFailed,
      feesPending: profile.locationPending || locationWrites.reactionPending || clock.componentFeesPending,
      retryLocation: locationWrites.retryLocation,
      profile: profile.profile,
      setProfileId: profile.setProfileId,
      profilePlan: profile.plan,
    }),
    [
      locationState.location,
      locationState.reactionSystem,
      structureFactors,
      reactionNetAvailable,
      profile.profiles,
      profile.profilesFailed,
      profile.refreshProfiles,
      clock.locationFailed,
      profile.locationPending,
      locationWrites.reactionPending,
      clock.componentFeesPending,
      locationWrites.retryLocation,
      profile.profile,
      profile.setProfileId,
      profile.plan,
    ],
  );
  const buildPlanValue = useMemo<BuildPlanValue>(
    () => ({
      ownedMe: owned.ownedMe,
      ownedDetail: owned.ownedDetail,
      ownedAssets: owned.ownedAssets,
      ownedTe: owned.ownedTe,
      meOverrides: ledger.meOverrides,
      setMeOverride: ledger.setMeOverride,
      resetMeOverride: ledger.resetMeOverride,
      teOverrides: ledger.teOverrides,
      setTeOverride: ledger.setTeOverride,
      resetTeOverride: ledger.resetTeOverride,
      ledger: ledger.ledger,
      ledgerMeOpts: ledger.ledgerMeOpts,
      buildTimes: ledger.buildTimes,
      skillTimeFactors: ledger.skillTimeFactors,
    }),
    [
      owned.ownedMe,
      owned.ownedDetail,
      owned.ownedAssets,
      owned.ownedTe,
      ledger.meOverrides,
      ledger.setMeOverride,
      ledger.resetMeOverride,
      ledger.teOverrides,
      ledger.setTeOverride,
      ledger.resetTeOverride,
      ledger.ledger,
      ledger.ledgerMeOpts,
      ledger.buildTimes,
      ledger.skillTimeFactors,
    ],
  );

  return (
    <PlannerContextProviders
      marketData={marketDataValue}
      plannerConfig={prefs}
      buildSetup={buildSetupValue}
      buildPlan={buildPlanValue}
    >
      {children}
      <Suspense fallback={null}>
        <PromiseSeeder promise={pricingPromise} onSeed={clock.seed} />
      </Suspense>
      <Suspense fallback={null}>
        <PromiseSeeder promise={historyPromise} onSeed={market.seedHistory} />
      </Suspense>
      <Suspense fallback={null}>
        <PromiseSeeder promise={adjustedPricesPromise} onSeed={clock.seedAdjustedPrices} />
      </Suspense>
    </PlannerContextProviders>
  );
}
