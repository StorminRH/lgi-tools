import { after } from 'next/server';
import { isExpired, storedExpiries } from '@/data/esi-store';
import { sheetDueKeys } from '@/features/character-sheet/keys';
import { getCharacterSheets } from '@/features/character-sheet/queries';
import { structuresDue } from '@/features/character-sheet/refresh';
import { canSyncSection } from '@/features/character-sheet/sync-eligibility';
import { jobsDueKeys } from '@/features/industry-jobs/keys';
import { getJobsForCharacters, listCharacterJobSyncStates } from '@/features/industry-jobs/queries';
import { getNetWorthHistory, upsertNetWorthDay } from '@/features/net-worth/queries';
import { characterAssetsDueKeys } from '@/features/owned-assets/keys';
import { listCharacterAssetRows, listCharacterAssetSyncStates } from '@/features/owned-assets/queries';
import { skillsDueKeys } from '@/features/skill-queue/keys';
import { getSkillRowsForCharacters, listCharacterSkillSyncStates } from '@/features/skill-queue/queries';
import { type LinkedCharacter, listLinkedCharacters } from '@/platform/auth/linked-characters';
import { scopeHolderOf } from '@/platform/auth/scope-health';
import type { EnumeratedOwner } from '@/platform/owner-sync';
import { isoDay } from '@/lib/iso-date';
import { refreshCharacterSheetsOnView } from '@/composition/sync/character-sheet-sync';
import { refreshJobsOnView } from '@/composition/sync/industry-jobs-sync';
import { refreshCharacterAssetsOnView } from '@/composition/sync/owned-assets-sync';
import { charactersWithHealth, listCharactersWithHealth } from '@/composition/sync/owner-sync-port';
import { refreshStateOf } from '@/composition/sync/refresh-state';
import { refreshSkillsOnView } from '@/composition/sync/skills-sync';
import type { RefreshState } from '@/lib/live-dataset';
import type { BoardResponse } from './api-contract';
import {
  assembleBoard,
  type BoardPilot,
  type BoardViewRaw,
  type ValuationRaw,
  collectNameIds,
  collectValuationTypeIds,
  netWorthSnapshot,
  toHistoryDay,
} from './board-assemble';
import { resolveNameBook } from './name-book';
import { resolveValuationBook, seedUnpricedTypes } from './price-book';

async function readPilots(linked: LinkedCharacter[], ids: number[]): Promise<BoardPilot[]> {
  const sheets = await getCharacterSheets(ids);
  return linked.map((character) => ({
    identity: {
      characterId: character.characterId,
      name: character.name,
      portraitUrl: character.portraitUrl,
      corporationId: character.corporationId,
      allianceId: character.allianceId,
    },
    health: scopeHolderOf(character),
    sheet: sheets.get(character.characterId) ?? null,
  }));
}

async function readBoardRaws(pilots: Promise<BoardPilot[]>, ids: number[]): Promise<BoardViewRaw[]> {
  const [rows, skills, skillStates, jobs, jobStates] = await Promise.all([
    pilots,
    getSkillRowsForCharacters(ids),
    listCharacterSkillSyncStates(ids),
    getJobsForCharacters(ids),
    listCharacterJobSyncStates(ids),
  ]);
  return rows.map((pilot) => {
    const id = pilot.identity.characterId;
    const skillRow = skills.get(id);
    return {
      ...pilot,
      skills: {
        data: skillRow?.data ?? null,
        levels: skillRow?.levels ?? null,
        refreshedAt: skillStates.get(id)?.lastRefreshedAt?.getTime() ?? null,
      },
      jobs: {
        data: jobs.get(id) ?? null,
        refreshedAt: jobStates.get(id)?.lastRefreshedAt?.getTime() ?? null,
      },
    };
  });
}

async function readValuationRaws(linked: LinkedCharacter[]): Promise<ValuationRaw[]> {
  const ids = linked.map((character) => character.characterId);
  const [pilots, assets, states] = await Promise.all([
    readPilots(linked, ids),
    listCharacterAssetRows(ids),
    listCharacterAssetSyncStates(ids),
  ]);
  return pilots.map((pilot) => {
    const id = pilot.identity.characterId;
    const refreshedAt = states.get(id)?.lastRefreshedAt?.getTime() ?? null;
    return {
      ...pilot,
      assets: { rows: refreshedAt === null ? null : (assets.get(id) ?? []), refreshedAt },
    };
  });
}

/**
 * Values the account from what Neon already holds (no ESI) and records the day; the last write of the day
 * wins. The nightly revalue runs it after the price sweep, and a character link runs it after that pilot's
 * first sync. A roster with no computable pilot records nothing, so a fresh account's chart never starts at
 * zero. Owned types the sweep has never priced are seeded so the next sweep prices them; until then the CCP
 * average values them.
 */
export async function recordNetWorthSnapshot(userId: string, now = new Date()): Promise<void> {
  const linked = await listLinkedCharacters(userId);
  if (linked.length === 0) return;
  const raws = await readValuationRaws(linked);
  const valuation = await resolveValuationBook(collectValuationTypeIds(raws));
  const snapshot = netWorthSnapshot(raws, valuation, isoDay(now));
  if (snapshot.pilotsIncluded > 0) await upsertNetWorthDay(userId, snapshot, now);
  await seedUnpricedTypes(valuation.unseeded);
}

// All four datasets are personal: every key is a character's, so a refusal
// is recorded on the answer's own row (`refusalKeyFor` is the identity) and
// one expiry read sees it, as `isDueFor` would. Corporation refusal keys
// belong to the separate corporation views and must never enter this plan.
const sheet = { name: 'sheet', keys: sheetDueKeys } as const;
const refreshers = {
  sheet: refreshCharacterSheetsOnView,
  skills: refreshSkillsOnView,
  jobs: refreshJobsOnView,
  assets: refreshCharacterAssetsOnView,
};
const datasets = [
  { name: 'skills', keys: skillsDueKeys },
  { name: 'jobs', keys: jobsDueKeys },
  sheet,
  { name: 'assets', keys: characterAssetsDueKeys },
] as const;

type Dataset = (typeof datasets)[number];

export function refreshBoardDatasets(userId: string): Promise<unknown> {
  return refreshPlan(userId, datasets);
}

function refreshPlan(userId: string, plan: readonly Dataset[]): Promise<unknown> {
  return Promise.allSettled(plan.map((dataset) => refreshers[dataset.name](userId)));
}

async function planRefresh(owners: readonly EnumeratedOwner[]): Promise<Dataset[]> {
  const groups = datasets.map(({ keys }) => keys(owners));
  const expiries = await storedExpiries(groups.flat());
  const now = Date.now();
  let offset = 0;
  return datasets.filter((_, i) => {
    const keys = groups[i]!;
    const start = offset;
    offset += keys.length;
    return keys.some((_, j) => isExpired(expiries[start + j] ?? null, now));
  });
}

type ReadSheets = (ids: number[]) => Promise<ReadonlyMap<number, BoardPilot['sheet']> | null>;

/**
 * Adds the sheet to a plan when only its structure pass is due. That pass
 * never sets `refreshing`: a lookup that keeps failing would otherwise keep
 * the board polling. A failed dataset read schedules no structure pass.
 */
async function withStructurePass(
  due: Dataset[],
  owners: readonly EnumeratedOwner[],
  readSheets: ReadSheets,
): Promise<Dataset[]> {
  if (due.includes(sheet)) return due;
  const ids = owners.filter((owner) => canSyncSection('structures', owner)).map((owner) => owner.characterId);
  if (ids.length === 0) return due;
  const sheets = await readSheets(ids).catch(() => null);
  if (sheets === null) return due;
  const now = new Date();
  try {
    return ids.some((id) => structuresDue(sheets.get(id) ?? null, now)) ? [...due, sheet] : due;
  } catch {
    // A malformed stored sheet must not cost the refresh that is already due.
    return due;
  }
}

async function scheduleDue(
  userId: string,
  due: Dataset[],
  owners: readonly EnumeratedOwner[],
  readSheets: ReadSheets,
): Promise<Dataset[] | 'paused'> {
  const run = await withStructurePass(due, owners, readSheets);
  // An otherwise fresh board has not checked the maintenance pause yet.
  if (due.length === 0 && run.length > 0 && await refreshStateOf(true) === 'paused') return 'paused';
  if (run.length > 0) after(() => refreshPlan(userId, run));
  return run;
}

/**
 * Schedules what is due once the plan settles, so a failed name or history
 * read still repairs stale data, and a failed plan falls back to every
 * dataset. While ESI is paused, due datasets wait. Never rejects.
 */
async function scheduleRefresh(
  userId: string,
  owners: readonly EnumeratedOwner[],
  planned: Promise<Dataset[]>,
  state: Promise<RefreshState>,
  readSheets: ReadSheets,
): Promise<Dataset[] | 'paused'> {
  let due: Dataset[];
  try {
    due = await planned;
    if ((await state) === 'paused') return 'paused';
    return await scheduleDue(userId, due, owners, readSheets);
  } catch {
    after(() => refreshBoardDatasets(userId));
    return [...datasets];
  }
}

export interface BoardMetrics {
  rosterMs?: number;
  datasetsMs?: number;
  namesMs?: number;
  historyMs?: number;
  freshnessMs?: number;
  /** The datasets scheduled; `sheet` can be here for its structure pass alone, which leaves `refreshing` false. */
  dueDatasets?: string[];
}

/** Independent reads overlap. Each duration is wall time, not additive CPU time. */
function timeBoardReads(metrics: BoardMetrics) {
  return async function timed<T>(key: Exclude<keyof BoardMetrics, 'dueDatasets'>, read: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await read();
    } finally {
      metrics[key] = Math.round(performance.now() - start);
    }
  };
}

/** Recheck the signed-in roster and expiries without rebuilding the board sent by the page. */
export async function getBoardFreshnessOnView(userId: string, metrics: BoardMetrics): Promise<RefreshState> {
  const timed = timeBoardReads(metrics);
  const owners = await timed('rosterMs', () => listCharactersWithHealth(userId));
  const due = await timed('freshnessMs', () => planRefresh(owners));
  const refreshing = await refreshStateOf(due.length > 0);
  const run = refreshing === 'paused' ? 'paused' : await scheduleDue(userId, due, owners, getCharacterSheets);
  return recordPlan(metrics, run, refreshing);
}

function recordPlan(metrics: BoardMetrics, run: Dataset[] | 'paused', refreshing: RefreshState): RefreshState {
  metrics.dueDatasets = run === 'paused' ? [] : run.map(({ name }) => name);
  return run === 'paused' ? 'paused' : refreshing;
}

async function readBoard(
  userId: string,
  metrics: BoardMetrics,
  schedule: typeof scheduleRefresh | null,
): Promise<BoardResponse> {
  const timed = timeBoardReads(metrics);
  const linked = await timed('rosterMs', () => listLinkedCharacters(userId));
  const owners = charactersWithHealth(linked);
  const ids = linked.map((character) => character.characterId);
  const pilots = readPilots(linked, ids);
  const rows = timed('datasetsMs', () => readBoardRaws(pilots, ids));
  const namesReady = pilots.then((read) => timed('namesMs', () => resolveNameBook(collectNameIds(read))));
  const planned = timed('freshnessMs', () => planRefresh(owners));
  const state = planned.then((due) => refreshStateOf(due.length > 0));
  const readSheets = () => rows.then((raws) => new Map(raws.map((raw) => [raw.identity.characterId, raw.sheet])));
  const scheduled = schedule?.(userId, owners, planned, state, readSheets);
  // A failed read hands the pending refresh decision to after(), so due work
  // still runs without holding the error response. `scheduled` never rejects.
  const [raws, names, history, refreshing] = await Promise.all([
    rows,
    namesReady,
    timed('historyMs', () => getNetWorthHistory(userId)),
    state,
  ]).catch((error: unknown) => {
    if (scheduled) after(() => scheduled);
    throw error;
  });
  const due = await (scheduled ?? withStructurePass(await planned, owners, readSheets));
  const status = recordPlan(metrics, due, refreshing);
  return { ...assembleBoard(raws, names, Date.now(), history.map(toHistoryDay)), refreshing: status };
}

export function getBoardForUserOnView(userId: string, metrics: BoardMetrics = {}): Promise<BoardResponse> {
  return readBoard(userId, metrics, scheduleRefresh);
}

/** Rendering can read the plan, but only a route handler may run refreshes that clear cache tags. */
export function getBoardFirstDraw(userId: string, metrics: BoardMetrics): Promise<BoardResponse> {
  return readBoard(userId, metrics, null);
}
