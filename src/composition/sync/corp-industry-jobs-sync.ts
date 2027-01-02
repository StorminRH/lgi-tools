import type { RefreshState } from '@/lib/live-dataset';
import { resolveUserCorpAccess } from '@/composition/corp-access';
import { isDue, recordRefusal } from '@/data/esi-store';
import { openReadSession } from '@/data/esi-store/session';
import { readCachedEntityNames } from '@/data/eve-data/entity-names';
import { refreshCorpJobsForUser } from '@/features/industry-jobs/corp-refresh';
import { jobTypeIds } from '@/features/industry-jobs/esi-projection';
import { corpEntityIds } from '@/features/industry-jobs/job-view';
import { corpJobsDueKeys, corpJobsKey } from '@/features/industry-jobs/keys';
import {
  getCorpJobsForUser,
  listCorpJobSyncStates,
  saveCorpJobs,
  saveCorpNeedsRole,
  stampCorpJobsFresh,
} from '@/features/industry-jobs/queries';
import type { CharacterJobsData, CorpJobsPort } from '@/features/industry-jobs/types';
import { singleFlight } from '@/lib/memoize';
import { inResolvedCorps } from '@/platform/auth/corp-access';
import { getLiveDatasetOnView, type OwnerRow } from './live-dataset-view';
import { listCharactersWithHealth, readRolesForSync, vendTokenFor } from './owner-sync-port';

function makeCorpJobsPort(): CorpJobsPort {
  return {
    now: () => new Date(),
    listMembers: listCharactersWithHealth,
    vendToken: vendTokenFor,
    readRoles: readRolesForSync,
    isDue: (userId, corporationId) => isDue([corpJobsKey(userId, corporationId)]),
    openSession: openReadSession,
    readJobs: (session, userId, corporationId, accessToken) =>
      session.readAuthed(corpJobsKey(userId, corporationId), accessToken),
    saveJobs: (userId, corporationId, jobs, etag) => saveCorpJobs(userId, corporationId, jobs, etag),
    saveNeedsRole: (userId, corporationId) => saveCorpNeedsRole(userId, corporationId),
    stampFresh: (userId, corporationId) => stampCorpJobsFresh(userId, corporationId),
    recordRefusal: (userId, corporationId, expiresAt) => recordRefusal([corpJobsKey(userId, corporationId)], expiresAt),
  };
}

const corpJobsInFlight = singleFlight((userId: string) => refreshCorpJobsForUser(makeCorpJobsPort(), userId));

/** The refresh a view schedules: concurrent calls for one user in this process share one run, and a call after it settles runs again. */
export function refreshCorpJobsOnView(userId: string) {
  return corpJobsInFlight(userId);
}

export interface ViewerCorpJobs {
  corporationId: number;
  data: CharacterJobsData | null;
  lastRefreshedAt: number | null;
  syncError: string | null;
}

export interface ViewerCorpJobsResult {
  corporations: ViewerCorpJobs[];
  names: Record<string, string>;
  entityNames: Record<string, string>;
  pendingEntityIds: number[];
  refreshing: RefreshState;
}

export async function getCorpJobsForUserOnView(userId: string): Promise<ViewerCorpJobsResult> {
  const resolving = resolveUserCorpAccess(userId);
  const characters = Promise.all([listCharactersWithHealth(userId), resolving])
    .then(([listed, access]) => inResolvedCorps(listed, access));
  const { rows, names, refreshing } = await getLiveDatasetOnView<CharacterJobsData, ViewerCorpJobs>(userId, {
    read: async (uid) => {
      const [access, syncStates] = await Promise.all([
        resolving,
        listCorpJobSyncStates(uid),
      ]);
      const owners: OwnerRow[] = syncStates
        .filter((state) => access.characterIdsByCorporation[state.corporationId] !== undefined)
        .map((state) => ({
          id: state.corporationId,
          lastRefreshedAt: state.lastRefreshedAt,
          syncError: state.syncError,
        }));
      const data = await getCorpJobsForUser(
        uid,
        owners.map((owner) => owner.id),
      );
      return { owners, data };
    },
    refresh: refreshCorpJobsOnView,
    dueKeys: corpJobsDueKeys,
    makeRow: (owner, data) => ({
      corporationId: owner.id,
      data,
      lastRefreshedAt: owner.lastRefreshedAt?.getTime() ?? null,
      syncError: owner.syncError ?? null,
    }),
    nameIds: (viewerCorpJobs) => jobTypeIds(viewerCorpJobs),
  }, characters);
  const { names: entityNames, pending } = await readCachedEntityNames(corpEntityIds(rows));
  return { corporations: rows, names, entityNames, pendingEntityIds: pending, refreshing };
}
