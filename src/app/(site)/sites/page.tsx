import { Suspense, ViewTransition } from 'react';
import { Banner } from '@/components/ui/banner';
import { OVERVIEW_MOTION } from '@/components/ui/focus-motion';
import { PageShell } from '@/components/ui/page-shell';
import { Skeleton, SkeletonGroup } from '@/components/ui/skeleton';
import { SitesFilterLayout } from '@/features/wormhole-sites/components/SitesFilterLayout';
import { selectDevSampleSites } from '@/features/wormhole-sites/dev-sample';
import { listPricedSiteDetails } from '@/features/wormhole-sites/queries';
import { siteForDisplay } from '@/features/wormhole-sites/site-presentation';
import { buildPageMetadata } from '@/lib/page-metadata';

export const metadata = buildPageMetadata({
  title: 'Wormhole Sites — Live Jita Loot & Resource Values',
  description:
    'Eve Online wormhole sites — combat, ore, gas, relic, and data — filterable by class and type, with live Jita prices on ore and gas resources and full NPC wave breakdowns.',
  canonical: '/sites',
});

function DevSampleBanner({
  sampled,
  shown,
  total,
}: {
  sampled: boolean;
  shown: number;
  total: number;
}) {
  if (!sampled) return null;
  return (
    <div data-dev-sample={`${shown}/${total}`} className="mb-4">
      <Banner tone="warn">
        DEV SAMPLE MODE — showing {shown} of {total} sites
        {' '}
        (LGI_SITES_SAMPLE=1)
      </Banner>
    </div>
  );
}

async function SitesCatalogue() {
  const allSites = await listPricedSiteDetails();
  const sample = selectDevSampleSites(allSites);
  const sites = sample ?? allSites;
  const fullCount = allSites.length;
  const sampled = sample !== null;

  return (
    <>
      <DevSampleBanner sampled={sampled} shown={sites.length} total={fullCount} />
      {/* Cards or table is an account setting read in the browser, so the
          prerendered page carries every site instead of waiting on a cookie. */}
      <SitesFilterLayout sites={sites.map(siteForDisplay)} />
    </>
  );
}

function SitesCatalogueFallback() {
  return (
    <SkeletonGroup label="Loading sites" className="flex w-full flex-col gap-4">
      <Skeleton className="h-10 w-full rounded-card" />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-40 w-full rounded-card" />
        ))}
      </div>
    </SkeletonGroup>
  );
}

/**
 * The priced catalogue lives until a price write clears its tag, so it
 * prerenders into the shell; the skeleton stands in only for a request
 * that has to build it.
 */
export default function SitesPage() {
  return (
    <ViewTransition {...OVERVIEW_MOTION} default="none">
      <PageShell mode="workspace" className="min-h-svh">
        <Suspense fallback={<SitesCatalogueFallback />}>
          <SitesCatalogue />
        </Suspense>
      </PageShell>
    </ViewTransition>
  );
}
