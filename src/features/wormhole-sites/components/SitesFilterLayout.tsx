'use client';

import { Activity, createContext, useCallback, useContext, useEffect, useRef, useState, ViewTransition, type ReactNode } from 'react';
import { usePreference } from '@/components/PreferencesProvider';
import { backAction, Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { OVERVIEW_MOTION, SHEET_MOTION } from '@/components/ui/focus-motion';
import { idsKey, parseIdsKey } from '@/lib/array';
import { useHydrating } from '@/lib/use-hydrating';
import { sitesView } from '@/lib/preferences';
import { withVisit } from '../recent-sites';
import { filteredRowHref, rowHref } from '../site-guide-url';
import { scannerSite, siteCandidates, withTotal, type LiveTotals } from '../site-search';
import { isWaveDrivenSiteType, SITE_TYPE_DISPLAY_ORDER } from '../site-type';
import type { SiteDetail } from '../types';
import { IconKey } from './EwarRow';
import { SiteCard } from './SiteCard';
import { SiteFinder, type Filters } from './SiteFinder';
import { useSiteGuide } from './use-site-guide';
import { SITE_TYPE_LABEL } from './wormhole-styles';

const INITIAL: Filters = { classes: [], types: [], query: '', sort: 'class' };
const RECENT_KEY = 'lgi.sites.recent';
const TableView = createContext<{ ids: Set<number>; query: string; visit: (id: number) => void } | null>(null);

/**
 * Which rows the current filters hide, the search they match, and how a row
 * reports being opened. A hidden row stays mounted to keep its open waves.
 */
export function useTableView() {
  const view = useContext(TableView);
  return {
    hides: (id: number) => view !== null && !view.ids.has(id),
    query: view?.query,
    visit: (id: number) => view?.visit(id),
  };
}

/** An open table row puts its own address in the bar. Filtering that row away takes the address with it. */
function useFilteredRowUrl(rows: SiteDetail[], guide: SiteDetail | null) {
  const shown = idsKey(rows.map(site => site.id));
  const guided = guide !== null;
  useEffect(() => {
    if (guided) return;
    const href = filteredRowHref(window.location, window.history.state, parseIdsKey(shown));
    if (href) window.history.replaceState(null, '', href);
  }, [shown, guided]);
}

function readRecent(): number[] {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter(Number.isInteger).slice(0, 5) : [];
  } catch { return []; }
}

function useRecentSites(sites: SiteDetail[]) {
  const hydrating = useHydrating();
  const [ids, setIds] = useState<number[] | null>(null);
  const current = ids ?? (hydrating ? [] : readRecent());
  function visit(id: number) {
    const next = withVisit(current, id);
    setIds(next);
    try { sessionStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* Keep in memory. */ }
  }
  const recent = current.flatMap(id => sites.filter(s => s.id === id));
  return { recent, visit };
}

function CardGroups({ results, query, visit, open, onTotal }: {
  results: SiteDetail[];
  query: string;
  visit: (id: number) => void;
  open: (site: SiteDetail) => void;
  onTotal: (site: SiteDetail, total: number) => void;
}) {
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
        <div data-card-grid>
          {group.map(site => (
            <SiteCard key={site.id} site={site} query={query} onVisit={visit} onGuide={open} onTotal={onTotal} />
          ))}
        </div>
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
      else if (item?.dataset.sitesRow) window.history.replaceState(null, '', rowHref(pending, window.location.search));
      summary?.focus({ preventScroll: true });
      item?.scrollIntoView({ block: 'center' });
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
  return { candidates: siteCandidates(sites, filters.classes, filters.query, filters.sort, totals), reportTotal };
}

function NoMatches({ filters, reset }: { filters: Filters; reset: () => void }) {
  return (
    <EmptyState>
      {filters.classes.length && filters.types.includes('ore') ? 'Ore sites have no class assigned. ' : 'No matching sites. '}
      <Button variant="bare" className="text-isk" onClick={reset}>Reset filters</Button>
    </EmptyState>
  );
}

export function SitesFilterLayout({ sites, table }: { sites: SiteDetail[]; table: ReactNode }) {
  const [view] = usePreference(sitesView);
  const [filters, setFilters] = useState(INITIAL);
  const { recent, visit } = useRecentSites(sites);
  const { guide, open, close, back } = useSiteGuide(sites);
  const focusSite = useRevealSite();
  const { candidates, reportTotal } = useCandidates(sites, filters);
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
    visit(id);
  }
  function paste(text: string) {
    const match = scannerSite(sites, text);
    if (!match) return false;
    change({ query: match.name, types: [], classes: [] });
    return true;
  }
  function showGuide(site: SiteDetail) {
    visit(site.id);
    open(site);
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
              <TableView.Provider value={{ ids: new Set(results.map(s => s.id)), query: filters.query, visit }}>
                <div hidden={!results.length}>{table}</div>
              </TableView.Provider>
            ) : (
              <CardGroups results={results} query={filters.query} visit={visit} open={showGuide} onTotal={reportTotal} />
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
            <SiteCard site={guide} presentation="standalone" query={filters.query} />
          </div>
        </ViewTransition>
      )}
    </div>
  );
}
