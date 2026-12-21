import { after } from 'next/server';
import { isExpired, storedExpiries } from '@/data/esi-store';
import { sheetDueKeys } from '@/features/character-sheet/keys';
import { getCharacterSheets, readSheetRow } from '@/features/character-sheet/queries';
import { structuresDue } from '@/features/character-sheet/refresh';
import { canSyncSection } from '@/features/character-sheet/sync-eligibility';
import { jobsDueKeys } from '@/features/industry-jobs/keys';
import { getJobsForCharacters, listCharacterJobSyncStates, readCharacterJobs } from '@/features/industry-jobs/queries';
import { getNetWorthHistory, upsertNetWorthDay } from '@/features/net-worth/queries';
import { characterAssetsDueKeys } from '@/features/owned-assets/keys';
import { listCharacterAssetRows, listCharacterAssetSyncStates, readOwnerAssetRows } from '@/features/owned-assets/queries';
import { skillsDueKeys } from '@/features/skill-queue/keys';
import {
  getSkillRowsForCharacters,
  listCharacterSkillSyncStates,
  readCharacterSkillRow,
} from '@/features/skill-queue/queries';
import { type LinkedCharacter, listLinkedCharacters } from '@/platform/auth/linked-characters';
import { scopeHolderOf } from '@/platform/auth/scope-health';
import type { EnumeratedOwner } from '@/platform/owner-sync';
import { mapByIdDroppingNulls } from '@/lib/fan-out';
import { isoDay } from '@/lib/iso-date';
import { refreshCharacterSheetsOnView } from '@/composition/sync/character-sheet-sync';
import { refreshJobsOnView } from '@/composition/sync/industry-jobs-sync';
import { refreshCharacterAssetsOnView } from '@/composition/sync/owned-assets-sync';
import { charactersWithHealth } from '@/composition/sync/owner-sync-port';
import { refreshSkillsOnView } from '@/composition/sync/skills-sync';
import type { BoardResponse } from './api-contract';
import {
  assembleBoard,
  type BoardRaw,
  collectNameIds,
  collectValuationTypeIds,
  netWorthSnapshot,
  toHistoryDay,
} from './board-assemble';
import { resolveNameBook } from './name-book';
import { resolveValuationBook, seedUnpricedTypes } from './price-book';

async function readRaws(linked: LinkedCharacter[], fresh = false): Promise<BoardRaw[]> {
  const ids = linked.map((character) => character.characterId);
  const [sheets, skills, skillStates, jobs, jobStates, assets, assetStates] = await Promise.all([
    fresh ? mapByIdDroppingNulls(ids, readSheetRow) : getCharacterSheets(ids),
    fresh ? mapByIdDroppingNulls(ids, readCharacterSkillRow) : getSkillRowsForCharacters(ids),
    listCharacterSkillSyncStates(ids),
    fresh ? mapByIdDroppingNulls(ids, readCharacterJobs) : getJobsForCharacters(ids),
    listCharacterJobSyncStates(ids),
    fresh
      ? mapByIdDroppingNulls(ids, (ownerId) => readOwnerAssetRows({ ownerType: 'character', ownerId }))
      : listCharacterAssetRows(ids),
    listCharacterAssetSyncStates(ids),
  ]);
  return linked.map((character) => {
    const id = character.characterId;
    const assetsSyncedAt = assetStates.get(id)?.lastRefreshedAt?.getTime() ?? null;
    const skillRow = skills.get(id);
    return {
      identity: {
        characterId: id,
        name: character.name,
        portraitUrl: character.portraitUrl,
        corporationId: character.corporationId,
        allianceId: character.allianceId,
      },
      health: scopeHolderOf(character),
      sheet: sheets.get(id) ?? null,
      skills: {
        data: skillRow?.data ?? null,
        levels: skillRow?.levels ?? null,
        refreshedAt: skillStates.get(id)?.lastRefreshedAt?.getTime() ?? null,
      },
      jobs: {
        data: jobs.get(id) ?? null,
        refreshedAt: jobStates.get(id)?.lastRefreshedAt?.getTime() ?? null,
      },
      assets: {
        rows: assetsSyncedAt === null ? null : (assets.get(id) ?? []),
        refreshedAt: assetsSyncedAt,
      },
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
  // SWR caches can still hold the pre-refresh view here; snapshots must read the completed writes.
  const raws = await readRaws(linked, true);
  const valuation = await resolveValuationBook(collectValuationTypeIds(raws));
  const snapshot = netWorthSnapshot(raws, valuation, isoDay(now));
  if (snapshot.pilotsIncluded > 0) await upsertNetWorthDay(userId, snapshot, now);
  await seedUnpricedTypes(valuation.unseeded);
}

// All four datasets are personal: every key is a character's, so a refusal
// is recorded on the answer's own row (`refusalKeyFor` is the identity) and
// one expiry read sees it, as `isDueFor` would. Corporation refusal keys
// belong to the separate corporation views and must never enter this plan.
const sheet = { name: 'sheet', keys: sheetDueKeys, refresh: refreshCharacterSheetsOnView };
const datasets = [
  { name: 'skills', keys: skillsDueKeys, refresh: refreshSkillsOnView },
  { name: 'jobs', keys: jobsDueKeys, refresh: refreshJobsOnView },
  sheet,
  { name: 'assets', keys: characterAssetsDueKeys, refresh: refreshCharacterAssetsOnView },
];

type Dataset = (typeof datasets)[number];

export function refreshBoardDatasets(userId: string): Promise<unknown> {
  return refreshPlan(userId, datasets);
}

function refreshPlan(userId: string, plan: Dataset[]): Promise<unknown> {
  return Promise.allSettled(plan.map((dataset) => dataset.refresh(userId)));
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

/** Whether the sheet refresh's structure pass has names to resolve or retry, which no stored answer's expiry shows. */
function structurePassDue(owners: readonly EnumeratedOwner[], raws: readonly BoardRaw[], now: Date): boolean {
  const sheets = new Map(raws.map((raw) => [raw.identity.characterId, raw.sheet]));
  return owners.some((owner) => canSyncSection('structures', owner) && structuresDue(sheets.get(owner.characterId) ?? null, now));
}

/**
 * Adds the sheet to a plan when only its structure pass is due. That pass
 * never sets `refreshing`: a lookup that keeps failing would otherwise keep
 * the board polling. A failed dataset read schedules no structure pass.
 */
async function withStructurePass(
  due: Dataset[],
  owners: readonly EnumeratedOwner[],
  rows: Promise<BoardRaw[]>,
): Promise<Dataset[]> {
  if (due.includes(sheet)) return due;
  const raws = await rows.catch(() => null);
  if (raws === null) return due;
  try {
    return structurePassDue(owners, raws, new Date()) ? [...due, sheet] : due;
  } catch {
    // A malformed stored sheet must not cost the refresh that is already due.
    return due;
  }
}

/**
 * Schedules what is due once the plan settles, so a failed name or history
 * read still repairs stale data, and a failed plan falls back to every
 * dataset. Never rejects.
 */
async function scheduleRefresh(
  userId: string,
  owners: readonly EnumeratedOwner[],
  planned: Promise<Dataset[]>,
  rows: Promise<BoardRaw[]>,
): Promise<Dataset[]> {
  let due: Dataset[];
  try {
    due = await planned;
  } catch {
    after(() => refreshBoardDatasets(userId));
    return datasets;
  }
  const run = await withStructurePass(due, owners, rows);
  if (run.length > 0) after(() => refreshPlan(userId, run));
  return run;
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
export async function getBoardForUserOnView(userId: string, metrics: BoardMetrics = {}): Promise<BoardResponse> {
  async function timed<T>(key: Exclude<keyof BoardMetrics, 'dueDatasets'>, read: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await read();
    } finally {
      metrics[key] = Math.round(performance.now() - start);
    }
  }

  const linked = await timed('rosterMs', () => listLinkedCharacters(userId));
  const owners = charactersWithHealth(linked);
  const rows = timed('datasetsMs', () => readRaws(linked));
  const planned = timed('freshnessMs', () => planRefresh(owners));
  const scheduled = scheduleRefresh(userId, owners, planned, rows);
  // A failed read hands the pending refresh decision to after(), so due work
  // still runs without holding the error response. `scheduled` never rejects.
  const [[raws, names], history, due] = await Promise.all([
    rows.then(async (read) => [read, await timed('namesMs', () => resolveNameBook(collectNameIds(read)))] as const),
    timed('historyMs', () => getNetWorthHistory(userId)),
    planned,
  ]).catch((error: unknown) => {
    after(() => scheduled);
    throw error;
  });
  metrics.dueDatasets = (await scheduled).map(({ name }) => name);
  const refreshing = due.length > 0;
  return { ...assembleBoard(raws, names, Date.now(), history.map(toHistoryDay)), refreshing };
}
