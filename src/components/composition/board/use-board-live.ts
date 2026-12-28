'use client';

import { useNow } from '@/lib/use-now';
import { boardEndpoint } from '@/composition/board/api-contract';
import { useLiveDataset } from '@/components/use-live-dataset';
import { boardIsCold } from './board-view-model';

export function useBoardLive() {
  const board = useLiveDataset(boardEndpoint, true, boardIsCold);
  const now = useNow(30_000);
  return { ...board, now };
}
