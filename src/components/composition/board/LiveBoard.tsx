'use client';

import { LoadFailed } from '@/components/ui/load-failed';
import { skillCatalogResource } from '@/data/eve-data/skill-catalog';
import { useClientResource } from '@/lib/client-resource';
import { BoardEmpty } from './BoardEmpty';
import { BoardSkeleton } from './BoardSkeleton';
import { HomeBoardView } from './HomeBoardView';
import { type BoardSeed, useBoardLive } from './use-board-live';

export function LiveBoard({ mainId, seed }: { mainId: number; seed?: BoardSeed }) {
  const { response, now, loading, retry } = useBoardLive(seed);
  // Skill names can arrive later without holding up the rest of the dashboard.
  const catalog = useClientResource(skillCatalogResource);
  if (loading) return <BoardSkeleton />;
  if (response === null) {
    return <LoadFailed title="Your characters didn't load" retryLabel="Retry loading your characters" onRetry={retry} />;
  }
  if (response.characters.length === 0) return <BoardEmpty />;
  return <HomeBoardView board={response} catalog={catalog.value} now={now} mainId={mainId} />;
}
