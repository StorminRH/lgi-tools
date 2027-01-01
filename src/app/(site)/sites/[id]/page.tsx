import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense, ViewTransition } from 'react';
import { JsonLd } from '@/components/composition/JsonLd';
import { SHEET_MOTION } from '@/components/ui/focus-motion';
import { PageShell } from '@/components/ui/page-shell';
import { Skeleton, SkeletonGroup } from '@/components/ui/skeleton';
import { eyebrow } from '@/components/ui/type-roles';
import { getCachedPricesFreshness } from '@/data/market-prices/cache';
import { loadNumericRouteEntity } from '@/transport/route-id';
import { SiteCard } from '@/features/wormhole-sites/components/SiteCard';
import { SiteMetaStrip } from '@/features/wormhole-sites/components/SiteMetaStrip';
import { SiteRowReturn } from '@/features/wormhole-sites/components/SiteRowReturn';
import { RelatedSites } from '@/features/wormhole-sites/components/RelatedSites';
import {
  getPricedSiteDetail,
  getSiteSearchIndex,
  sitePriceTypeIds,
} from '@/features/wormhole-sites/queries';
import { siteForDisplay } from '@/features/wormhole-sites/site-presentation';
import { deriveSiteMeta } from '@/features/wormhole-sites/site-meta';
import { selectRelatedSites } from '@/features/wormhole-sites/related-sites';
import { buildPageMetadata } from '@/lib/page-metadata';
import { withSearchParams } from '@/lib/search-params';
import { buildBreadcrumbList } from '@/lib/structured-data';
import { readOr } from '../../read-or';

export async function generateStaticParams(): Promise<{ id: string }[]> {
  const sites = await getSiteSearchIndex();
  return sites.map((s) => ({ id: String(s.id) }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const result = await loadNumericRouteEntity(params, getPricedSiteDetail);
  if (!result) notFound();
  const { id, entity: site } = result;

  const { title, description } = deriveSiteMeta(site);
  return buildPageMetadata({ title, description, canonical: `/sites/${id}`, socialImage: 'route' });
}

function BackLink({ href }: { href: string }) {
  return (
    <Link
      href={href}
      transitionTypes={['board-close']}
      className={eyebrow({ font: 'inherit', weight: 'inherit' })}
    >
      ← Back to sites
    </Link>
  );
}

async function BackToSitesLink({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const href = withSearchParams('/sites', '', {
    type: typeof sp.type === 'string' ? sp.type : null,
    class: typeof sp.class === 'string' ? sp.class : null,
  });
  return <BackLink href={href} />;
}

async function GuideMeta({ source }: { source: string }) {
  const freshness = await readOr(
    '[sites] price timestamp unavailable',
    async () => getCachedPricesFreshness(await sitePriceTypeIds()),
    null,
  );
  return <SiteMetaStrip source={source} lastPriceUpdate={freshness?.lastUpdatedAt ?? null} />;
}

function SiteDetailFallback() {
  return (
    <SkeletonGroup label="Loading site" className="flex w-full flex-col items-center gap-4 pb-20">
      <Skeleton className="h-4 w-40 self-start" />
      <Skeleton className="h-10 w-full max-w-[56rem]" />
      <Skeleton className="h-64 w-full max-w-[56rem] rounded-card" />
    </SkeletonGroup>
  );
}

export async function SiteDetailContent({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const result = await loadNumericRouteEntity(params, getPricedSiteDetail);
  if (!result) notFound();
  const { id, entity: site } = result;
  const relatedSites = selectRelatedSites(await getSiteSearchIndex(), id);

  const breadcrumbJsonLd = buildBreadcrumbList([
    { name: 'Wormhole Sites', path: '/sites' },
    { name: site.name, path: `/sites/${id}` },
  ]);

  return (
    <>
      <JsonLd data={breadcrumbJsonLd} />
      <h1 className="sr-only">{site.name}</h1>
      <div className="w-full mb-4">
        <Suspense fallback={<BackLink href="/sites" />}>
          <BackToSitesLink searchParams={searchParams} />
        </Suspense>
      </div>
      <div className="w-full mb-4">
        <Suspense fallback={<SiteMetaStrip source={site.sourceTab} lastPriceUpdate={null} />}>
          <GuideMeta source={site.sourceTab} />
        </Suspense>
      </div>
      <div className="w-full">
        <div className="mx-auto w-full max-w-[56rem]">
          <SiteCard site={siteForDisplay(site)} presentation="standalone" />
        </div>
        <RelatedSites sites={relatedSites} />
      </div>
    </>
  );
}

export default function SiteDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <ViewTransition {...SHEET_MOTION} default="none">
      <PageShell mode="detail">
        <SiteRowReturn />
        <div className="mx-auto flex max-w-[56rem] flex-col items-center pb-20">
          <Suspense fallback={<SiteDetailFallback />}>
            <SiteDetailContent params={params} searchParams={searchParams} />
          </Suspense>
        </div>
      </PageShell>
    </ViewTransition>
  );
}
