'use client';

import dynamic from 'next/dynamic';
import { useAuth } from '@/platform/auth/components/AuthProvider';
import { BoardFrame } from './BoardFrame';
import type { BoardSeed } from './use-board-live';
import { BoardSkeleton } from './BoardSkeleton';

const LiveBoard = dynamic(() => import('./LiveBoard').then((mod) => mod.LiveBoard), {
  loading: BoardSkeleton,
});

// Keep the server-rendered demo slot from eagerly importing the live board UI.
export const DemoBoardView = dynamic(() => import('./HomeBoardView').then((mod) => mod.HomeBoardView), {
  loading: BoardSkeleton,
});

// A sibling of the hero, never its parent: the session resolves after the
// static shell paints, and only this slot may change when it does.
export function HomeSignedInBoard({ seed, pending }: { seed?: BoardSeed; pending?: boolean }) {
  const { session } = useAuth();
  if (!session) return null;
  return (
    <BoardFrame>
      {pending ? <BoardSkeleton /> : <LiveBoard mainId={session.characterId} seed={seed} />}
    </BoardFrame>
  );
}
