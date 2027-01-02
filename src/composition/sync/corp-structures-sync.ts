import type { CorporationsResponse } from '@/features/owned-structures/api-contract';
import type { RefreshState } from '@/lib/live-dataset';
import { after, connection } from 'next/server';
import { type CorpViewer, readCorpViewer, resolveCorpViewer } from '@/composition/corp-viewer';
import { withCorpContextDueKeys } from '@/data/corp-holdings/context-sync';
import { isDueFor, recordRefusalFor } from '@/data/esi-store';
import { openReadSession } from '@/data/esi-store/session';
import { corpStructuresDueKeys, corpStructuresKey } from '@/features/owned-structures/keys';
import type { StructuresAccess } from '@/platform/auth/corp-visibility';
import {
  countCorpStructures,
  type CorpStructureCompletion,
  getCorpStructureRigs,
  getCorpStructures,
  listCorpStructureSyncStates,
  saveCorpStructures,
  stampCorpStructuresFresh,
} from '@/features/owned-structures/queries';
import { refreshCorpStructuresForUser } from '@/features/owned-structures/refresh';
import type {
  CorpStructurePageStructure,
  CorpStructurePageView,
  CorpStructuresPageResult,
  CorpStructureRow,
  CorpStructuresPort,
} from '@/features/owned-structures/types';
import { resolveEntityNames } from '@/data/eve-data/entity-names';
import { nameOrUnresolved } from '@/lib/format/names';
import { singleFlight } from '@/lib/memoize';
import { refreshDue } from './live-dataset-view';
import { listCharactersWithHealth, readRolesForSync, vendTokenFor } from './owner-sync-port';

/** The port of one user's pass: the corporation answer is shared, but a due check and a refusal are this user's. */
function makeCorpStructuresPort(userId: string): CorpStructuresPort {
  return {
    now: () => new Date(),
    listMembers: listCharactersWithHealth,
    vendToken: vendTokenFor,
    readRoles: readRolesForSync,
    isDue: (corporationId) => isDueFor(userId, [corpStructuresKey(corporationId)]),
    openSession: openReadSession,
    readStructures: (session, corporationId, accessToken) => session.readPaged(corpStructuresKey(corporationId), accessToken),
    saveStructures: (corporationId, rows, etags, tx) => saveCorpStructures(corporationId, rows, etags, tx),
    stampFresh: (corporationId) => stampCorpStructuresFresh(corporationId),
    recordRefusal: (corporationId, expiresAt) => recordRefusalFor(userId, [corpStructuresKey(corporationId)], expiresAt),
  };
}

/** The structures refresh a route read schedules: concurrent calls for one user in this process share one run, and a call after it settles runs again. */
const refreshCorpStructuresOnView = singleFlight((userId: string) =>
  refreshCorpStructuresForUser(makeCorpStructuresPort(userId), userId));

/** Schedules the refresh, and says whether it, or the corp context refresh resolveCorpViewer scheduled, will reach ESI. */
async function scheduleCorpStructuresRefresh(userId: string, viewer: CorpViewer): Promise<RefreshState> {
  const refreshing = await structuresDue(userId, viewer);
  if (refreshing === true) after(() => refreshCorpStructuresOnView(userId));
  return refreshing;
}

async function loadCorpViewer(userId: string): Promise<CorpViewer> {
  await connection();
  return resolveCorpViewer(userId);
}

async function loadFreshness(corporationIds: number[]): Promise<Map<number, number>> {
  const syncStates = await listCorpStructureSyncStates(corporationIds);
  return new Map(syncStates.map((s) => [s.corporationId, s.lastRefreshedAt.getTime()]));
}

function visibleStructures(access: StructuresAccess, rows: CorpStructureRow[] | undefined): CorpStructureRow[] {
  return access === 'none' ? [] : rows ?? [];
}

function withCompletion(
  structure: CorpStructureRow,
  rigsByStructure: ReadonlyMap<number, CorpStructureCompletion>,
): CorpStructurePageStructure {
  const completion = rigsByStructure.get(structure.structureId);
  return { ...structure, rigTypeIds: completion?.rigTypeIds ?? [], taxPct: completion?.taxPct ?? null };
}

/**
 * The corp structures the planner may build in: each one the viewer's grant
 * shows, completed with its stored rigs and tax, and whether a refresh will
 * reach ESI behind them. Structures and rigs are read together, and the
 * refresh is scheduled even when the viewer has no corporations.
 */
export async function getAvailableCorpStructuresForUser(
  userId: string,
): Promise<{ structures: CorpStructurePageStructure[]; refreshing: RefreshState }> {
  const viewer = await loadCorpViewer(userId);
  const { corporations } = viewer;
  const corporationIds = corporations.map((corp) => corp.corporationId);
  const [structuresByCorp, rigsByStructure, refreshing] = await Promise.all([
    getCorpStructures(corporationIds),
    getCorpStructureRigs(corporationIds),
    scheduleCorpStructuresRefresh(userId, viewer),
  ]);

  const structures = corporations.flatMap(({ corporationId, grant }) =>
    visibleStructures(grant.structures, structuresByCorp.get(corporationId)).map((s) =>
      withCompletion(s, rigsByStructure),
    ),
  );
  return { structures, refreshing };
}

function structuresDue(userId: string, viewer: CorpViewer) {
  return refreshDue(userId, withCorpContextDueKeys(corpStructuresDueKeys)(viewer.characters));
}

function membership({ corporationId, grant, sharing }: CorpViewer['corporations'][number], names: Record<string, string>) {
  return {
    corporationId,
    corporationName: nameOrUnresolved(names, corporationId, 'corporation'),
    structureAccess: grant.structures,
    canManageSharing: grant.manageSharing,
    sharing,
  };
}

/** Full structures, rigs and stored freshness are needed only in the editor. */
export async function getCorpStructuresPageData(userId: string): Promise<CorpStructuresPageResult> {
  const viewer = await loadCorpViewer(userId);
  const { corporations } = viewer;
  const corporationIds = corporations.map((corp) => corp.corporationId);
  if (corporationIds.length === 0) return { corporations: [], refreshing: false };

  const [structuresByCorp, freshnessByCorp, rigsByStructure, names, refreshing] = await Promise.all([
    getCorpStructures(corporationIds),
    loadFreshness(corporationIds),
    getCorpStructureRigs(corporationIds),
    resolveEntityNames(corporationIds, { interactive: true }),
    scheduleCorpStructuresRefresh(userId, viewer),
  ]);

  const rows: CorpStructurePageView[] = corporations.map((corp) => ({
    ...membership(corp, names),
    structures: visibleStructures(corp.grant.structures, structuresByCorp.get(corp.corporationId)).map((s) =>
      withCompletion(s, rigsByStructure),
    ),
    lastRefreshedAt: freshnessByCorp.get(corp.corporationId) ?? null,
  }));
  return { corporations: rows, refreshing };
}

async function corporationSummary(
  userId: string,
  viewer: CorpViewer,
  check: typeof structuresDue,
): Promise<CorporationsResponse> {
  const { corporations: members, affiliationsPending } = viewer;
  if (members.length === 0) return { corporations: [], refreshing: false, affiliationsPending };
  const visible = members.filter((corp) => corp.grant.structures !== 'none');
  const [counts, names, refreshing] = await Promise.all([
    countCorpStructures(visible.map((corp) => corp.corporationId)),
    resolveEntityNames(members.map((corp) => corp.corporationId), { interactive: true }),
    check(userId, viewer),
  ]);
  const corporations = members.map((corp) => ({
    ...membership(corp, names),
    structureCount: corp.grant.structures === 'none' ? null : counts.get(corp.corporationId) ?? 0,
  }));
  return { corporations, refreshing, affiliationsPending };
}

/** Renders only inspect freshness. The route handler owns refreshes that clear tags. */
export async function getCorporationsFirstDraw(userId: string): Promise<CorporationsResponse> {
  return corporationSummary(userId, await readCorpViewer(userId), structuresDue);
}

export async function getCorporationsOnView(userId: string): Promise<CorporationsResponse> {
  return corporationSummary(userId, await loadCorpViewer(userId), scheduleCorpStructuresRefresh);
}
