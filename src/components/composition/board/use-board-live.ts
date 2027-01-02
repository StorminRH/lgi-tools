'use client';

import { useNow } from '@/lib/use-now';
import { singleFlight } from '@/lib/memoize';
import { apiFetch } from '@/transport/api-client';
import type { ReadIdentity } from '@/platform/auth/read-identity';
import { type BoardResponse, boardEndpoint, boardFreshnessEndpoint } from '@/composition/board/api-contract';
import { type DatasetSeed, useLiveDataset } from '@/components/use-live-dataset';
import { boardIsCold } from './board-view-model';

export type BoardSeed = DatasetSeed<BoardResponse>;

const refreshSeed = singleFlight(async (_identity: ReadIdentity) => {
  const result = await apiFetch(boardFreshnessEndpoint, { signal: AbortSignal.timeout(4_000) });
  // Fall back to the full live reader on timeout or failure.
  return result.ok ? result.data : null;
});

export function useBoardLive(seed?: BoardSeed) {
  const board = useLiveDataset(boardEndpoint, true, boardIsCold, undefined, seed, refreshSeed);
  const now = useNow(30_000);
  return { ...board, now };
}
