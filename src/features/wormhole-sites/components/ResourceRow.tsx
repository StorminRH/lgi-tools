'use client';

import { Dot } from '@/components/ui/dot';
import { LivePrice } from '@/components/ui/live-price';
import type { StaticTableColumn } from '@/components/ui/static-table';
import { isHackingSiteType } from '../site-type';
import type { SiteType } from '../types';
import type { ResourceRowView } from './resource-row-view';
import { HACKING_DOT_TONE } from './wormhole-styles';

type Column = StaticTableColumn<ResourceRowView>;

function guideColumn(key: 'units' | 'rate', label: string): Column {
  return {
    key,
    label,
    align: 'right',
    headerClassName: 'site-resource-extra',
    className: 'site-resource-extra',
    render: (row) => row[key],
  };
}

export function resourceColumns(siteType: SiteType, guide: boolean): StaticTableColumn<ResourceRowView>[] {
  const hacking = isHackingSiteType(siteType);
  const extended = guide && !hacking;
  const columns: Column[] = [{
    key: 'name',
    label: hacking ? 'Container' : siteType === 'gas' ? 'Gas' : 'Material',
    rowHeader: true,
    render: (row) => (
      <>
        {hacking && <Dot tone={HACKING_DOT_TONE[siteType]} className="mr-1.5" />}
        <span className={row.matched ? 'text-isk' : 'text-name'}>{row.name}</span>
        {extended && <small>{row.units} units</small>}
      </>
    ),
  }];
  if (extended) columns.push(guideColumn('units', 'Units'));
  if (!hacking) {
    columns.push({
      key: 'volume',
      label: 'Volume (m³)',
      align: 'right',
      render: (row) => row.volume,
    });
  }
  if (extended) columns.push(guideColumn('rate', 'ISK / m³'));
  columns.push({
    key: 'value',
    label: 'Est. ISK',
    align: 'right',
    className: 'text-isk',
    render: (row) => (
      <>
        {row.eligible ? (
          <LivePrice value={row.value} pending={row.pending} className="font-data" />
        ) : (
          <span className="font-data">{row.value}</span>
        )}
        {extended && <small>{row.rate} ISK/m³</small>}
      </>
    ),
  });
  return columns;
}
