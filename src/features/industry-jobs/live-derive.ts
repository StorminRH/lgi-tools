import type { CorpJobsResponse, JobsResponse } from './api-contract';
import { deriveJobStatus, jobTimes } from './job-state';

export type ViewerJobs = JobsResponse['characters'][number];
export type ViewerCorpJobs = CorpJobsResponse['corporations'][number];
type JobBoard = NonNullable<ViewerJobs['data']>;

function reDeriveBoard(board: JobBoard, now: number): JobBoard {
  return {
    jobs: board.jobs.map((job) => {
      const status = deriveJobStatus(job.status, jobTimes(job).end, now);
      return status === job.status ? job : { ...job, status };
    }),
  };
}

export function deriveJobsByCharacter(response: JobsResponse | null, now: number): Map<number, ViewerJobs> {
  const map = new Map<number, ViewerJobs>();
  for (const character of response?.characters ?? []) {
    map.set(
      character.characterId,
      character.data === null ? character : { ...character, data: reDeriveBoard(character.data, now) },
    );
  }
  return map;
}

export function deriveCorpJobs(response: CorpJobsResponse | null, now: number): ViewerCorpJobs[] {
  return (response?.corporations ?? []).map((corp) =>
    corp.data === null ? corp : { ...corp, data: reDeriveBoard(corp.data, now) },
  );
}

/** The board's stored names, with the looked-up name for each id the board asked about. */
export function mergeEntityNames(
  response: CorpJobsResponse | null, lateNames: Record<string, string>,
): Record<string, string> {
  const names = { ...lateNames, ...response?.entityNames };
  for (const id of response?.pendingEntityIds ?? []) {
    const late = lateNames[id];
    if (late !== undefined) names[id] = late;
  }
  return names;
}
