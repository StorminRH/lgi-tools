'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LivePrice } from '@/components/ui/live-price';
import { SectionFooter } from '@/components/ui/section-footer';
import { StaticTable } from '@/components/ui/static-table';
import { dedupe } from '@/lib/array';
import { formatIskShort } from '@/lib/format/isk';
import { isLivePricedResource } from '../live-isk';
import type { TextMatch } from '../site-search';
import type { SiteResource, SiteType } from '../types';
import { useLivePriceLookup } from './live-price-lookup';
import { resourceColumns } from './ResourceRow';
import { deriveResourceRowView, resourceTotal } from './resource-row-view';
import {
  SiteLiveContext,
  useSiteLive,
  type SiteLiveValue,
} from './site-live-context';

function eligibleTypeIdsOf(resources: SiteResource[]): number[] {
  return dedupe(resources.filter(isLivePricedResource).map((r) => r.typeId));
}

export function SiteLiveProvider({
  resources,
  paused = false,
  children,
}: {
  resources: SiteResource[];
  /** Hidden while still mounted. It asks for nothing, and asks again only once its resources are back in view. */
  paused?: boolean;
  children?: ReactNode;
}) {
  const eligibleTypeIds = useMemo(() => eligibleTypeIdsOf(resources), [resources]);

  const [asked, setAsked] = useState(false);
  if (paused && asked) setAsked(false);
  const requestEnable = useCallback(() => setAsked(true), []);

  const lookup = useLivePriceLookup(eligibleTypeIds, {
    enabled: asked,
    refreshKey: paused ? 'hidden' : 'shown',
  });

  const value = useMemo<SiteLiveValue>(
    () => ({ ...lookup, asked, requestEnable }),
    [lookup, asked, requestEnable],
  );

  return <SiteLiveContext.Provider value={value}>{children}</SiteLiveContext.Provider>;
}

function LiveSiteTotal({ resources }: { resources: SiteResource[] }) {
  const { isk, pending } = resourceTotal(resources, useSiteLive());
  return <LivePrice value={formatIskShort(isk, { unit: true })} pending={pending} />;
}

/** Asks for prices once any part of the element is on screen, wherever the page was scrolled to when it appeared. */
function useAskInView() {
  const { asked, requestEnable } = useSiteLive();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || asked) return;
    // Watches until the ask is taken: one that lands as the row is being hidden is dropped, and must not be the last.
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) requestEnable();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [asked, requestEnable]);
  return ref;
}

export function SiteHeaderTotal({ resources }: { resources: SiteResource[] }) {
  return <LiveSiteTotal resources={resources} />;
}

export function SiteResourcesLive({
  resources,
  siteType,
  footerLabel,
  guide = false,
  matches,
}: {
  resources: SiteResource[];
  siteType: SiteType;
  footerLabel?: string;
  guide?: boolean;
  matches?: TextMatch;
}) {
  const live = useSiteLive();
  const ref = useAskInView();
  return (
    <>
      <div ref={ref} className="site-resources" data-guide={guide || undefined}>
        <StaticTable
          ariaLabel="Site resources"
          columns={resourceColumns(siteType, guide)}
          rows={resources.map((resource) => deriveResourceRowView(resource, live, matches))}
          getRowKey={(row) => row.id}
        />
      </div>
      {footerLabel && (
        <SectionFooter label={footerLabel} value={<LiveSiteTotal resources={resources} />} />
      )}
    </>
  );
}
