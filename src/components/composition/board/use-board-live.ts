'use client';

import { useNow } from '@/lib/use-now';
import { type BoardResponse, boardEndpoint } from '@/composition/board/api-contract';
import { type DatasetSeed, useLiveDataset } from '@/components/use-live-dataset';
import { boardIsCold } from './board-view-model';

export type BoardSeed = DatasetSeed<BoardResponse>;

export function useBoardLive(seed?: BoardSeed) {
  const board = useLiveDataset(boardEndpoint, true, boardIsCold, undefined, seed);
  const now = useNow(30_000);
  return { ...board, now };
}
