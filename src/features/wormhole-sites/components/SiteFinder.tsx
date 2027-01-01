'use client';

import { useEffect, useEffectEvent, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { floatSurface } from '@/components/ui/card';
import { ChipToggleGroup, ToggleRow } from '@/components/ui/chip-toggle';
import { cn } from '@/components/ui/cn';
import { ChevronDownIcon, RetryIcon } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { Menu, MenuItem, menuRow } from '@/components/ui/menu';
import { isPopupOpen } from '@/components/ui/popup-open';
import { Select } from '@/components/ui/select';
import { StatusAnnouncement } from '@/components/ui/status-announcement';
import { pageTitle } from '@/components/ui/type-roles';
import { isSearchShortcut } from '../site-search';
import { WORMHOLE_CLASSES } from '../site-taxonomy';
import { SITE_TYPE_DISPLAY_ORDER } from '../site-type';
import type { SiteDetail, SiteType, WormholeClass } from '../types';
import { IconKey } from './IconKey';
import { SITE_TYPE_LABEL } from './wormhole-styles';

export interface Filters {
  classes: WormholeClass[];
  types: SiteType[];
  query: string;
  sort: string;
}

export interface FinderProps {
  filters: Filters;
  resultQuery: string;
  change: (patch: Partial<Filters>) => void;
  candidates: SiteDetail[];
  results: SiteDetail[];
  recent: SiteDetail[];
  table: boolean;
  reset: () => void;
  paste: (text: string) => boolean;
  reveal: (id: number) => void;
}

function FilterGroup<T extends string>({ label, choices, value, change, counts, names }: {
  label: string;
  choices: readonly T[];
  value: T[];
  change: (value: T[]) => void;
  counts?: SiteDetail[];
  names?: Record<T, string>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="mr-1 hidden text-small text-muted lg:inline">{label}</span>
      <Button variant="bare" className="rounded-full px-2 py-1.5 text-small"
        aria-pressed={!value.length} onClick={() => change([])}>
        All {counts && <small className="ml-1">{counts.length}</small>}
      </Button>
      <ChipToggleGroup label={'Filter by ' + label.toLowerCase()} value={value}
        onValueChange={next => change(choices.filter(item => next.includes(item)))} className="gap-0.5">
        {choices.map(item => (
          <ToggleRow key={item} value={item} className="gap-1 rounded-full px-2 text-small">
            {names?.[item] ?? item}
            {counts && <small>{counts.filter(site => site.siteType === item).length}</small>}
          </ToggleRow>
        ))}
      </ChipToggleGroup>
    </div>
  );
}

function SiteSearch({ filters, change, paste, results, resultQuery, reveal }: FinderProps) {
  // Enter immediately after a scanner paste must open its result, never the preceding query's.
  const submitted = useRef<string | null>(null);
  useEffect(() => {
    if (submitted.current !== filters.query) submitted.current = null;
    if (resultQuery !== submitted.current) return;
    submitted.current = null;
    if (results.length === 1 && results[0]) reveal(results[0].id);
  }, [filters.query, resultQuery, results, reveal]);
  const ref = useRef<HTMLInputElement>(null);
  // The static input accepts keystrokes before React attaches onChange.
  // Adopt that value on hydration so the list agrees with the visible text.
  const adoptSearch = useEffectEvent(() => {
    const query = ref.current?.value;
    if (query && !filters.query) change({ query });
  });
  useEffect(() => {
    adoptSearch();
    function shortcut(event: KeyboardEvent) {
      if (!isSearchShortcut(event) || isPopupOpen()) return;
      event.preventDefault();
      ref.current?.select();
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);
  return (
    <Input prompt ref={ref} type="search" aria-label="Search sites" className="min-w-0 flex-1 sm:max-w-[22rem]"
      placeholder="Site, resource or paste…" value={filters.query}
      trailing={<Kbd className="hidden sm:inline-flex">/</Kbd>}
      onChange={event => change({ query: event.target.value })}
      onPaste={event => { if (paste(event.clipboardData.getData('text/plain'))) event.preventDefault(); }}
      onKeyDown={event => {
        if (event.key !== 'Enter') return;
        if (filters.query !== resultQuery) submitted.current = filters.query;
        else if (results.length === 1 && results[0]) reveal(results[0].id);
      }} />
  );
}

const SORTS = [
  { value: 'class', label: 'Class' },
  { value: 'name', label: 'Name' },
  { value: 'dps', label: 'Peak DPS' },
  { value: 'value', label: 'Value' },
];

function resultsStatus(count: number): string {
  if (count === 0) return 'No matching sites';
  return count === 1 ? '1 site' : `${count} sites`;
}

export function SiteFinder(props: FinderProps) {
  const { filters, candidates, results, change, recent, reset, reveal, table } = props;
  return (
    <div data-site-finder className={cn(floatSurface, 'mb-4 rounded-panel py-3')}>
      <StatusAnnouncement>{resultsStatus(results.length)}</StatusAnnouncement>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className={pageTitle({ className: 'mr-auto' })}>Wormhole Sites</h1>
        <Button variant="bare" className="gap-2 text-ui text-muted hover:text-isk md:order-last" onClick={reset}>
          <RetryIcon /> Reset
        </Button>
        <div className="flex w-full min-w-0 items-center justify-end gap-2 md:w-auto md:flex-1">
          <SiteSearch {...props} />
          {!table && <Select value={filters.sort} onValueChange={sort => change({ sort })}
            items={SORTS} ariaLabel="Sort sites" className="w-28 shrink-0" />}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        <FilterGroup label="Class" choices={WORMHOLE_CLASSES} value={filters.classes} change={classes => change({ classes })} />
        <FilterGroup label="Site type" choices={SITE_TYPE_DISPLAY_ORDER} value={filters.types}
          counts={candidates} names={SITE_TYPE_LABEL} change={types => change({ types })} />
        <div className="ml-auto flex items-center gap-4">
          {recent.length > 0 && (
            <Menu label="Recent sites" trigger={<><span>Recent</span><ChevronDownIcon /></>}
              triggerClassName="flex items-center gap-1 text-small text-text" align="end">
              {recent.map(site => (
                <MenuItem key={site.id} className={menuRow} onClick={() => reveal(site.id)}>
                  {site.name}
                </MenuItem>
              ))}
            </Menu>
          )}
          <IconKey />
        </div>
      </div>
    </div>
  );
}
