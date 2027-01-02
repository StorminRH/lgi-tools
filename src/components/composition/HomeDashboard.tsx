import { Suspense, type ReactNode } from 'react';
import { getFullSession } from '@/composition/session';
import { type BoardMetrics, getBoardFirstDraw } from '@/composition/board/board-view';
import { boardEndpoint } from '@/composition/board/api-contract';
import { observeCostPromise } from '@/data/telemetry/cost-metrics';
import { requestNow } from '@/lib/request-now';
import { unstable_rethrow } from 'next/navigation';
import { BoardSkeleton } from '@/components/composition/board/BoardSkeleton';
import { HomeSignedInBoard } from '@/components/composition/board/HomeSignedInBoard';
import { HomeHero } from '@/components/composition/HomeHero';
import { SignedInFold } from '@/components/composition/SignedInFold';

async function readInitialBoard() {
  try {
    const session = await getFullSession();
    if (session?.characterId == null) return undefined;
    const metrics: BoardMetrics = {};
    const response = await observeCostPromise(
      getBoardFirstDraw(session.user.id, metrics),
      'owned_data_read',
      { endpoint: boardEndpoint.path, source: 'page' },
      undefined,
      (board) => ({ ...metrics, returned: board.characters.length, refreshing: board.refreshing }),
    );
    return {
      response,
      owner: { userId: session.user.id, characterId: session.characterId },
      readAt: await requestNow(),
      needsRefresh: metrics.dueDatasets?.length !== 0,
    };
  } catch (error) {
    unstable_rethrow(error);
    console.error('Initial board unavailable', error);
    return undefined;
  }
}

async function InitialBoard() {
  return <HomeSignedInBoard seed={await readInitialBoard()} />;
}

export function HomeDashboard({ demoSlot }: { demoSlot?: ReactNode }) {
  return (
    <div className="flex flex-col gap-10 [--fold-gap:--spacing(10)]">
      <SignedInFold pendingFallback={<BoardSkeleton />}>
        <HomeHero />
      </SignedInFold>
      {demoSlot}
      <div className="empty:hidden">
        <Suspense fallback={<HomeSignedInBoard pending />}><InitialBoard /></Suspense>
      </div>
    </div>
  );
}
