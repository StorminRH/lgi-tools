'use client';

import { useSearchParams } from 'next/navigation';
import { memo, useEffect, useMemo } from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/components/ui/cn';
import { Pill } from '@/components/ui/pill';
import { floatingRow, SortableTable, type SortableColumn } from '@/components/ui/sortable-table';
import { UrlSync } from '@/components/ui/url-sync';
import { formatIskShort } from '@/lib/format/isk';
import { defaultDirFor, parseTableSort, siteScramTotal, sortSitesForTable, type SortableKey } from '../sort';
import { displayableResources } from '../resource-display';
import { siteClassSet } from '../site-filter';
import { primarySiteIsk } from '../site-type';
import { pushSiteSort, restoreReturnedRow } from '../site-guide-url';
import type { SiteDetail } from '../types';
import { visitSite } from '../recent-sites';
import type { TextMatch } from '../site-search';
import { LazySiteDetails } from './LazySiteDetails';
import { SiteLiveProvider } from './SiteResourcesLive';
import { SITE_TYPE_LABEL, SITE_TYPE_TONE, siteClassPill } from './wormhole-styles';


const COLUMNS: SortableColumn<SiteDetail>[] = [
  {
    key: 'name',
    label: 'Name',
    render: (s) => (
      <span data-site-name className="truncate text-name">
        {s.name}
      </span>
    ),
  },
  {
    key: 'type',
    label: 'Type',
    render: (s) => (
      <Pill tone={SITE_TYPE_TONE[s.siteType]} size="sm">
        {SITE_TYPE_LABEL[s.siteType]}
      </Pill>
    ),
  },
  {
    key: 'isk',
    label: 'ISK',
    align: 'right',
    render: (s) => <span className="tabular-nums">{formatIskShort(primarySiteIsk(s))}</span>,
  },
  {
    key: 'blueLoot',
    label: 'Blue loot',
    align: 'right',
    render: (s) => <span className="tabular-nums text-muted">{formatIskShort(s.blueLootIsk)}</span>,
  },
  {
    key: 'scrams',
    label: 'Scrams',
    align: 'right',
    render: (s) => {
      const total = siteScramTotal(s);
      return (
        <span className={`tabular-nums ${total === 0 ? 'text-muted' : ''}`}>{total === 0 ? '—' : total}</span>
      );
    },
  },
  {
    key: 'class',
    label: 'Class',
    render: (s) => {
      const pill = siteClassPill(s);
      return pill ? (
        <Pill tone={pill.tone} size="sm">{pill.label}</Pill>
      ) : (
        <span className="text-muted">—</span>
      );
    },
  },
];

export const SitesTable = memo(function SitesTable({ sites, visibleIds, matches }: {
  sites: SiteDetail[];
  visibleIds: ReadonlySet<number>;
  matches?: TextMatch;
}) {
  const { sortKey, sortDir } = parseTableSort(useSearchParams());
  useEffect(() => restoreReturnedRow(visibleIds), [visibleIds]);
  // Keep filtered rows mounted so expanding a wave survives a filter change.
  const hides = (id: number) => !visibleIds.has(id);
  const sorted = useMemo(() => sortSitesForTable(sites, sortKey, sortDir), [sites, sortKey, sortDir]);

  return (
    <Card className="overflow-hidden">
      <SortableTable<SiteDetail>
        columns={COLUMNS}
        rows={sorted}
        gridColsClass="grid-cols-[2.4fr_0.9fr_0.7fr_0.8fr_0.6fr_0.7fr]"
        sortKey={sortKey}
        sortDir={sortDir}
        basePath="/sites"
        currentParams={{}}
        onSort={pushSiteSort}
        defaultDirFor={(k) => defaultDirFor(k as SortableKey)}
        getRowKey={(s) => s.id}
        emptyState="No sites match this filter combination."
        renderRow={({ row, cells, key, gridColsClass }) => (
          <UrlSync
            key={key}
            basePath="/sites"
            entityId={row.id}
            className={cn(floatingRow, 'overflow-hidden')}
            hidden={hides(row.id)}
          >
            <details
              data-sites-row={row.id}
              className="[&[open]>summary]:bg-row-sites-on [&>summary>*]:min-w-0"
              data-site-type={row.siteType}
              data-site-cls={siteClassSet(row).join(',')}
              onToggle={({ target, currentTarget }) => {
                // A nested wave's toggle reaches here too in builds of React where toggle bubbles.
                if (target !== currentTarget) return;
                if (currentTarget.open) visitSite(row.id);
                // Once closed it is no longer history's row, so Forward leaves it alone if the reader reopens it.
                else delete currentTarget.dataset.restored;
              }}
            >
              <summary
                className={cn(
                  'list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none grid items-center gap-4 px-3 py-2.5 transition-colors hover:bg-row-sites-hover',
                  gridColsClass,
                )}
              >
                {cells}
              </summary>
              <SiteLiveProvider resources={displayableResources(row.resources)} paused={hides(row.id)}>
                <div className="border-t border-border-soft bg-bg-deep/60">
                  <LazySiteDetails site={row} matches={matches} table />
                </div>
              </SiteLiveProvider>
            </details>
          </UrlSync>
        )}
      />
    </Card>
  );
});
