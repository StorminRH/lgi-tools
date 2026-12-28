import type { ReactNode } from 'react';
import { BoardSkeleton } from '@/components/composition/board/BoardSkeleton';
import { HomeSignedInBoard } from '@/components/composition/board/HomeSignedInBoard';
import { HomeHero } from '@/components/composition/HomeHero';
import { SignedInFold } from '@/components/composition/SignedInFold';

export function HomeDashboard({ demoSlot }: { demoSlot?: ReactNode }) {
  return (
    <div className="flex flex-col gap-10 [--fold-gap:--spacing(10)]">
      <SignedInFold pendingFallback={<BoardSkeleton />}>
        <HomeHero />
      </SignedInFold>
      {demoSlot}
      <div className="empty:hidden">
        <HomeSignedInBoard />
      </div>
    </div>
  );
}
