'use client';

import { Activity, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, ViewTransition, type ReactNode } from 'react';
import { usePreference, usePreferencesReady } from '@/components/PreferencesProvider';
import { backAction, Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { OVERVIEW_MOTION, SHEET_MOTION } from '@/components/ui/focus-motion';
import { idsKey, parseIdsKey } from '@/lib/array';
import { sitesView } from '@/lib/preferences';
import { useRecentSiteIds, visitSite } from '../recent-sites';
import { closeRestoredRows, followSiteRow, nameSiteRow, restoreReturnedRow, syncSiteRow } from '../site-guide-url';
import { scannerSite, siteCandidates, siteTextMatch, withTotal, type LiveTotals, type TextMatch } from '../site-search';
import { isWaveDrivenSiteType, SITE_TYPE_DISPLAY_ORDER } from '../site-type';
import type { SiteDetail } from '../types';
import { IconKey } from './EwarRow';
import { SiteCard } from './SiteCard';
import { SiteFinder, type Filters } from './SiteFinder';
import { SitesTable } from './SitesTable';
import { stackCards } from './stack-cards';
import { useSiteGuide } from './use-site-guide';
import { SITE_TYPE_LABEL } from './wormhole-styles';

const INITIAL: Filters = { classes: [], types: [], query: '', sort: 'class' };

/** An open table row puts its own address in the bar. Filtering that row away takes the address with it. */
function useFilteredRowUrl(rows: SiteDetail[], guide: SiteDetail | null) {
  const shown = idsKey(rows.map(site => site.id));
  const guided = guide !== null;
  useEffect(() => {
    if (guided) return;
    const ids = parseIdsKey(shown);
    const say = (what: string) => console.log(`P ${Math.round(performance.now())} ${what} event=${window.event?.type} guide=${window.history.state?.lgiSiteGuide} named=${window.history.state?.lgiOpenEntry} row=${document.querySelector('[data-sites-row="21"]')?.hasAttribute('open')} restored=${document.querySelector('[data-sites-row="21"]')?.hasAttribute('data-restored')}`);
    say('table effect');
    const followRow = () => { say('follow'); followSiteRow(ids); };
    syncSiteRow(ids);
    window.addEventListener('popstate', followRow);
    return () => {
      say('table cleanup');
      window.removeEventListener('popstate', followRow);
      if (localStorage.getItem('diag:new') === '1' && window.event?.type === 'popstate') closeRestoredRows();
    };
  }, [shown, guided]);
}

function CardGrid({ ids, children }: { ids: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Before paint, and again whenever the list changes, so a new card never shows unsized.
  useLayoutEffect(() => (ref.current ? stackCards(ref.current) : undefined), [ids]);
  return <div ref={ref} data-card-grid>{children}</div>;
}

function CardGroups({ results, matches, visit, open, onTotal }: {
  results: SiteDetail[];
  matches?: TextMatch;
  visit: (id: number) => void;
  open: (site: SiteDetail) => void;
  onTotal: (site: SiteDetail, total: number) => void;
}) {
  const ready = usePreferencesReady();
  useEffect(() => {
    // Cards are also the loading default. Discard a pending row return
    // only once we know the reader really chose cards.
    if (ready) restoreReturnedRow(new Set());
  }, [ready]);
  return SITE_TYPE_DISPLAY_ORDER.map(type => {
    const group = results.filter(s => s.siteType === type);
    if (!group.length) return null;
    return (
      <section key={type} className="mb-9">
        <div className="mb-3 flex items-center gap-3">
          <h2 className="text-nav font-semibold text-name">{SITE_TYPE_LABEL[type]} sites
            <span className="ml-2 rounded-full bg-row-sites-hover px-2 py-0.5 font-data text-caption text-muted">{group.length}</span>
          </h2>
          <span className="h-px flex-1 bg-border" />
          <span className="text-small text-muted">{isWaveDrivenSiteType(type) ? 'Blue loot · ISK' : 'Resource value · ISK'}</span>
        </div>
        <CardGrid ids={idsKey(group.map(site => site.id))}>
          {group.map(site => (
            <SiteCard key={site.id} site={site} matches={matches} onVisit={visit} onGuide={open} onTotal={onTotal} />
          ))}
        </CardGrid>
      </section>
    );
  });
}

function useRevealSite() {
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => {
    if (pending === null) return;
    const frame = requestAnimationFrame(() => {
      const item = document.querySelector<HTMLElement>(`[data-site-card="${pending}"],[data-sites-row="${pending}"]`);
      const summary = item?.querySelector('summary');
      if (!summary?.closest('details')?.open) summary?.click();
      // Opening a row sends its address to the bar; one that is already open has to be sent here.
      else if (item?.dataset.sitesRow) nameSiteRow(pending);
      summary?.focus({ preventScroll: true });
      item?.scrollIntoView({ block: 'start' });
      setPending(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pending]);
  return setPending;
}

/** The sites the search and class filters leave, ordered by what their cards show now. */
function useCandidates(sites: SiteDetail[], filters: Filters) {
  const [totals, setTotals] = useState<LiveTotals>(() => new Map());
  const reportTotal = useCallback((site: SiteDetail, total: number) =>
    setTotals(current => withTotal(current, site, total)), []);
  const matches = useMemo(() => siteTextMatch(sites, filters.query), [sites, filters.query]);
  return { candidates: siteCandidates(sites, filters.classes, matches, filters.sort, totals), matches, reportTotal };
}

function NoMatches({ filters, reset }: { filters: Filters; reset: () => void }) {
  return (
    <EmptyState>
      {filters.classes.length && filters.types.includes('ore') ? 'Ore sites have no class assigned. ' : 'No matching sites. '}
      <Button variant="bare" className="text-isk" onClick={reset}>Reset filters</Button>
    </EmptyState>
  );
}

export function SitesFilterLayout({ sites }: { sites: SiteDetail[] }) {
  const [view] = usePreference(sitesView);
  const [filters, setFilters] = useState(INITIAL);
  const recent = useRecentSiteIds().flatMap(id => sites.filter(s => s.id === id));
  const { guide, open, close, back } = useSiteGuide(sites);
  const focusSite = useRevealSite();
  const { candidates, matches, reportTotal } = useCandidates(sites, filters);
  const results = candidates.filter(s => !filters.types.length || filters.types.includes(s.siteType));
  const root = useRef<HTMLDivElement>(null);
  useFilteredRowUrl(view === 'table' ? results : [], guide);

  function change(patch: Partial<Filters>) {
    setFilters(current => ({ ...current, ...patch }));
    if (root.current && root.current.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
  }
  function reveal(id: number) {
    if (!results.some(s => s.id === id)) change(INITIAL);
    focusSite(id);
    visitSite(id);
  }
  function paste(text: string) {
    const match = scannerSite(sites, text);
    if (!match) return false;
    change({ query: match.name, types: [], classes: [] });
    return true;
  }

  return (
    <div ref={root} className="pb-16">
      <Activity mode={guide ? 'hidden' : 'visible'}>
        <ViewTransition {...OVERVIEW_MOTION} default="none">
          <div>
            <SiteFinder filters={filters} change={change} candidates={candidates} results={results}
              table={view === 'table'} reset={() => change(INITIAL)} recent={recent} reveal={reveal} paste={paste} />
            {!results.length && <NoMatches filters={filters} reset={() => change(INITIAL)} />}
            {view === 'table' ? (
              <div hidden={!results.length}>
                <Suspense fallback={null}>
                  <SitesTable sites={sites} visibleIds={new Set(results.map(s => s.id))} matches={matches} />
                </Suspense>
              </div>
            ) : (
              <CardGroups results={results} matches={matches} visit={visitSite} open={open} onTotal={reportTotal} />
            )}
          </div>
        </ViewTransition>
      </Activity>
      {guide && (
        <ViewTransition {...SHEET_MOTION} default="none">
          <div className="mx-auto max-w-[56rem]">
            <div className="mb-5 flex items-center justify-between">
              <Button ref={back} variant="bare" className={backAction} onClick={close}>← Back to sites</Button>
              <IconKey />
            </div>
            <h1 className="sr-only">{guide.name}</h1>
            <SiteCard site={guide} presentation="standalone" matches={matches} />
          </div>
        </ViewTransition>
      )}
    </div>
  );
}
