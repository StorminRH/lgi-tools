import type { RefreshState } from '@/lib/live-dataset';
import { isDue, recordRefusal } from '@/data/esi-store';
import { openReadSession } from '@/data/esi-store/session';
import { jobTypeIds } from '@/features/industry-jobs/esi-projection';
import { characterJobsKey, jobsDueKeys } from '@/features/industry-jobs/keys';
import {
  getJobsForCharacters,
  listCharacterJobSyncStates,
  saveCharacterJobs,
  stampCharacterJobsFresh,
} from '@/features/industry-jobs/queries';
import { refreshJobsForUser } from '@/features/industry-jobs/refresh';
import type { CharacterJobsData, JobsPort } from '@/features/industry-jobs/types';
import { singleFlight } from '@/lib/memoize';
import { characterRow, getLiveDatasetOnView, readCharacterOwners } from './live-dataset-view';
import { listCharactersWithHealth, vendTokenFor } from './owner-sync-port';

function makeJobsPort(): JobsPort {
  return {
    now: () => new Date(),
    listCharacters: listCharactersWithHealth,
    vendToken: vendTokenFor,
    isDue: (characterId) => isDue([characterJobsKey(characterId)]),
    openSession: openReadSession,
    readJobs: (session, characterId, accessToken) => session.readAuthed(characterJobsKey(characterId), accessToken),
    saveJobs: (characterId, jobs, etag) => saveCharacterJobs(characterId, jobs, etag),
    stampFresh: (characterId) => stampCharacterJobsFresh(characterId),
    recordRefusal: (characterId, expiresAt) => recordRefusal([characterJobsKey(characterId)], expiresAt),
  };
}

const jobsInFlight = singleFlight((userId: string) => refreshJobsForUser(makeJobsPort(), userId));

/** The refresh a view schedules: concurrent calls for one user in this process share one run, and a call after it settles runs again. */
export function refreshJobsOnView(userId: string) {
  return jobsInFlight(userId);
}

export interface ViewerJobs {
  characterId: number;
  data: CharacterJobsData | null;
  lastRefreshedAt: number | null;
}

export interface ViewerJobsResult {
  characters: ViewerJobs[];
  names: Record<string, string>;
  refreshing: RefreshState;
}

export async function getJobsForUserOnView(userId: string): Promise<ViewerJobsResult> {
  const { rows, names, refreshing } = await getLiveDatasetOnView<CharacterJobsData, ViewerJobs>(userId, {
    read: (_uid, characters) => readCharacterOwners(characters, getJobsForCharacters, listCharacterJobSyncStates),
    refresh: refreshJobsOnView,
    dueKeys: (_uid, owners) => jobsDueKeys(owners),
    makeRow: characterRow,
    nameIds: (viewerJobs) => jobTypeIds(viewerJobs),
  });
  return { characters: rows, names, refreshing };
}
