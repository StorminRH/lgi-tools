'use client';

import { useEffect, useState } from 'react';
import { Banner } from '@/components/ui/banner';
import { cn } from '@/components/ui/cn';
import { OverlayScroll } from '@/components/ui/overlay-scroll';
import { Skeleton } from '@/components/ui/skeleton';
import { shareCancellable } from '@/lib/memoize';
import { apiFetch } from '@/transport/api-client';
import { siteDetailEndpoint, type SiteDetail } from './api-contract';
import { SiteCard } from './components/SiteCard';

export {
  ScannerEstIskCell,
  ScannerLivePricesProvider,
  useScannerEstIskSum,
} from './components/ScannerLivePrices';

export { useSiteCatalogue } from './site-catalogue';

export interface SiteCardWidgetProps {
  siteId: number;
  className?: string;
}

type WidgetState =
  | { siteId: number; status: 'loading' }
  | { siteId: number; status: 'ready'; site: SiteDetail }
  | { siteId: number; status: 'error' };

// Atlas can show several windows for a site. Share their request, then
// reuse only successful reads for at most the API's browser freshness window.
const cards = new Map<number, { site: SiteDetail; until: number }>();
const loadWidgetState = shareCancellable<WidgetState>(async (key, signal) => {
  const siteId = Number(key);
  const cached = cards.get(siteId);
  if (cached && cached.until > Date.now()) return { siteId, status: 'ready', site: cached.site };
  const result = await apiFetch(siteDetailEndpoint, { params: { id: siteId }, signal });
  if (!result.ok || signal.aborted) return { siteId, status: 'error' };
  cards.set(siteId, { site: result.data, until: Date.now() + 60_000 });
  return { siteId, status: 'ready', site: result.data };
});

function WidgetContent({ state }: { state: WidgetState }) {
  if (state.status === 'loading') {
    return (
      <Skeleton
        className="min-h-40 flex-1 rounded-card"
        label="Loading wormhole site"
      />
    );
  }
  if (state.status === 'error') {
    return (
      <Banner tone="warn" className="m-auto">
        This wormhole site could not be loaded.
      </Banner>
    );
  }
  return (
    <OverlayScroll className="flex-1">
      <SiteCard
        site={state.site}
        presentation="widget"
        className="border-0 bg-transparent shadow-none"
      />
    </OverlayScroll>
  );
}

export function SiteCardWidget({
  siteId,
  className,
}: SiteCardWidgetProps) {
  const [state, setState] = useState<WidgetState>({
    siteId,
    status: 'loading',
  });

  useEffect(() => {
    const controller = new AbortController();
    let ignore = false;

    void loadWidgetState(String(siteId), controller.signal).then((nextState) => {
      if (!ignore) setState(nextState);
    });

    return () => {
      ignore = true;
      controller.abort();
    };
  }, [siteId]);

  const visibleState: WidgetState =
    state.siteId === siteId ? state : { siteId, status: 'loading' };

  return (
    <section
      aria-label="Wormhole site card widget"
      aria-busy={visibleState.status === 'loading'}
      className={cn(
        'flex h-full min-h-0 w-full flex-col overflow-hidden',
        className,
      )}
    >
      <WidgetContent state={visibleState} />
    </section>
  );
}
