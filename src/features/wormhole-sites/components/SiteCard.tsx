'use client';

import Link from 'next/link';
import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { usePreference } from '@/components/PreferencesProvider';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Collapsible } from '@/components/ui/collapsible';
import { ChevronDownIcon } from '@/components/ui/icons';
import { sitesDetailMode } from '@/lib/preferences';
import { visitSite } from '../recent-sites';
import { displayableResources } from '../resource-display';
import type { TextMatch } from '../site-search';
import { isWaveDrivenSiteType } from '../site-type';
import type { SiteDetail } from '../types';
import { LazySiteDetails } from './LazySiteDetails';
import { SiteCardHeader } from './SiteCardHeader';
import { SiteDetailsBody } from './SiteDetailsBody';
import { SiteLiveProvider } from './SiteResourcesLive';
import { openedInPlace } from './opened-in-place';
import { resourceTotal } from './resource-row-view';
import { deriveSiteCardHeaderView } from './site-card-header-view';
import { useSiteLive } from './site-live-context';

function actionLabel(site: SiteDetail) {
  if (isWaveDrivenSiteType(site.siteType)) return `Waves & triggers (${site.waves.length})`;
  const units = displayableResources(site.resources).length;
  const count = deriveSiteCardHeaderView(site).defenders;
  return `${units} ${site.siteType === 'gas' ? 'clouds' : 'materials'} · ${count} defender${count === 1 ? '' : 's'}`;
}

/** Waits for the slide, because the card has its full height only once its content is open. */
async function scrollOnceOpen(details: HTMLDetailsElement) {
  if (!await openedInPlace(details, () => window.scrollY)) return;
  const card = details.parentElement!;
  if (card.getBoundingClientRect().bottom > window.innerHeight - 30) {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.parentElement?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
  }
}

export type CardActions = {
  site: SiteDetail;
  matches?: TextMatch;
  onVisit?: (id: number) => void;
  onGuide?: (site: SiteDetail) => void;
  /** Hears the resource total the card shows, on mount and whenever a refresh changes it. */
  onTotal?: (site: SiteDetail, total: number) => void;
};

function CatalogueCard({ site, matches, onVisit, onGuide, onTotal }: CardActions) {
  const [detailMode] = usePreference(sitesDetailMode);
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  const total = resourceTotal(displayableResources(site.resources), useSiteLive()).isk;
  // Before paint, so the Value order never lags the header.
  useLayoutEffect(() => onTotal?.(site, total), [onTotal, site, total]);
  return (
    <div ref={root}>
      <Collapsible slide className="border-b-0" headerClassName="flex-col items-stretch gap-2 px-4 pt-3 pb-2.5"
        open={open} onOpenChange={next => {
          setOpen(next);
          if (!next) return;
          onVisit?.(site.id);
          void scrollOnceOpen(root.current!.querySelector('details')!);
        }} header={<SiteCardHeader site={site} compact matches={matches} />}>
        <div id={id}><LazySiteDetails site={site} matches={matches} expanded={detailMode === 'expanded'} /></div>
      </Collapsible>
      <div className="flex items-center justify-between gap-2 border-t border-border-soft px-4 text-small font-semibold">
        <Button variant="bare" className="gap-1.5 py-3 text-text hover:text-isk" aria-expanded={open}
          aria-controls={id} onClick={() => root.current?.querySelector('summary')?.click()}>
          <ChevronDownIcon className={open ? 'rotate-180 text-isk' : 'text-isk'} />
          {open ? 'Collapse' : actionLabel(site)}
        </Button>
        <Link href={`/sites/${site.id}`} prefetch={false} data-guide-link={site.id}
          aria-label={`View guide for ${site.name}`} className="shrink-0 py-3 text-isk hover:underline"
          onNavigate={event => {
            if (!onGuide) return;
            event.preventDefault();
            onGuide(site);
          }}>
          View guide →
        </Link>
      </div>
    </div>
  );
}

export const SiteCard = memo(function SiteCard({ className, presentation = 'catalogue', ...props }: CardActions & {
  className?: string;
  presentation?: 'catalogue' | 'standalone' | 'widget';
}) {
  const { site } = props;
  useEffect(() => {
    if (presentation === 'standalone') visitSite(site.id);
  }, [presentation, site.id]);
  const resources = displayableResources(site.resources);
  if (presentation === 'standalone') {
    return (
      <article data-site-card data-presentation={presentation} className="mx-auto w-full max-w-[56rem]">
        <SiteLiveProvider resources={resources}>
          <header className="mb-5 flex flex-col gap-3"><SiteCardHeader site={site} guide /></header>
          <SiteDetailsBody site={site} guide matches={props.matches} />
        </SiteLiveProvider>
      </article>
    );
  }
  return (
    <Card data-site-card={site.id} data-presentation={presentation} className={className}>
      <SiteLiveProvider resources={resources}>
        {presentation === 'catalogue' ? <CatalogueCard {...props} /> : (
          <>
            <div className="flex flex-col gap-2 px-4 py-3"><SiteCardHeader site={site} /></div>
            <SiteDetailsBody site={site} expanded />
          </>
        )}
      </SiteLiveProvider>
    </Card>
  );
});
