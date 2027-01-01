'use client';

import { useConvexAuthed } from '@/data/convex/use-convex-authed';
import { ChainLive } from './ChainLive';

export function ChainHost({ mapId }: { readonly mapId: string }) {
  const authed = useConvexAuthed();

  if (!authed) return <div aria-busy="true" className="h-full w-full" />;
  return <ChainLive mapId={mapId} />;
}
