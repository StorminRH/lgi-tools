'use client';

import { useMemo, useState } from 'react';
import { TypeIcon } from '@/components/type-icon';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/components/ui/cn';
import { Pill } from '@/components/ui/pill';
import { SegmentedControl } from '@/components/ui/segmented';
import { Tabs } from '@/components/ui/tabs';
import { eyebrow } from '@/components/ui/type-roles';
import { SITE_TYPE_LABEL } from '@/features/wormhole-sites/components/wormhole-styles';
import { formatIskShort } from '@/lib/format/isk';
import { formatQuantity } from '@/lib/format/number';
import { type ProfileScale, profileScale, ResourceTable, RunProfile, scrollingSegments, SitePortrait, TackleChips } from './parts';
import { shortEhp, SITE_GROUPS, type ShipBrief, type SiteBrief, type SiteGroup, type WaveBrief } from './site-brief';
import { SiteGuide } from './SiteGuide';
import { useSiteView } from './use-site-view';

const FLEET_OPTIONS = [500, 1000, 2000, 5000].map((dps) => ({ value: String(dps), label: formatQuantity(dps) }));

const minutes = (ehp: number, fleetDps: number) => ehp / fleetDps / 60;

const tackleShips = ({ tackle }: SiteBrief) => tackle.scram + tackle.web + tackle.neut;

const SORTS = {
  pay: { label: 'Best paid', read: (site: SiteBrief) => -site.value },
  rate: { label: 'Best per minute', read: (site: SiteBrief) => -site.value / Math.max(1, site.ehp) },
  safe: { label: 'Least damage', read: (site: SiteBrief) => site.peak?.dps ?? 0 },
  quick: { label: 'Quickest', read: (site: SiteBrief) => site.ehp },
  tackle: { label: 'Least tackle', read: tackleShips },
} as const;
type SortKey = keyof typeof SORTS;

const ROW_COLUMNS = 'grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[17rem_minmax(0,1fr)_6.5rem_5.5rem_1.5rem]';

function ShootingTime({ site, fleetDps }: { site: SiteBrief; fleetDps: number }) {
  const time = minutes(site.ehp, fleetDps);
  return (
    <span className="hidden flex-col text-right font-data tabular-nums lg:flex">
      <span className="text-lead font-semibold leading-tight text-name">{time < 1 ? '<1' : formatQuantity(time)} min</span>
      <span className="text-micro text-muted">{shortEhp(site.ehp)} EHP</span>
    </span>
  );
}

function ProfileRow({ site, scale, fleetDps, expanded, onToggle }: { site: SiteBrief; scale: ProfileScale; fleetDps: number; expanded: boolean; onToggle: () => void }) {
  return (
    <Button variant="bare" onClick={onToggle} aria-expanded={expanded} className={cn('grid w-full items-center gap-x-6 gap-y-3 rounded-card px-4 py-3 text-left hover:bg-row-on', ROW_COLUMNS)}>
      <span className="flex min-w-0 items-center gap-3">
        <SitePortrait image={site.image} size={40} />
        <span className="flex min-w-0 flex-col">
          <span className="line-clamp-2 text-nav font-semibold leading-tight text-name">{site.name}</span>
          <span className="font-data text-micro text-muted">{SITE_TYPE_LABEL[site.type]} · peak {formatQuantity(site.peak?.dps ?? 0)} DPS</span>
        </span>
      </span>
      <span className="max-lg:order-last max-lg:col-span-2">
        <RunProfile site={site} scale={scale} className="h-11" />
      </span>
      <ShootingTime site={site} fleetDps={fleetDps} />
      <span className="flex flex-col text-right font-data tabular-nums">
        <span className="text-lead font-semibold leading-tight text-isk">{formatIskShort(site.value)}</span>
        <span className="text-micro text-muted">ISK</span>
      </span>
      <span aria-hidden className={cn('hidden text-center text-muted transition-transform lg:block', expanded && 'rotate-180')}>▾</span>
    </Button>
  );
}

function LaneShip({ ship }: { ship: ShipBrief }) {
  return (
    <li className={cn('flex min-w-0 items-center gap-2.5 py-1.5', ship.optional && 'opacity-60')}>
      <TypeIcon typeId={ship.typeId} size={32} alt="" mono={ship.name} className="rounded-ctl" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-ui text-name">{ship.quantity}× {ship.name}</span>
        <span className="font-data text-micro tabular-nums text-muted">{formatQuantity(ship.dps)} DPS{ship.optional ? ' · optional' : ''}</span>
      </span>
      {ship.trigger && <Pill tone="orange">{ship.trigger}</Pill>}
    </li>
  );
}

function WaveLane({ wave, last, fleetDps }: { wave: WaveBrief; last: boolean; fleetDps: number }) {
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-ctl border border-border-soft bg-bg-deep/60 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-display text-h3 font-bold text-name">{wave.label}</span>
        <span className="font-data text-micro tabular-nums text-muted">{formatQuantity(Math.max(1, minutes(wave.ehp, fleetDps)))} min</span>
      </div>
      <span className="font-data text-ui tabular-nums text-text">{formatQuantity(wave.dps)} DPS · {shortEhp(wave.ehp)}</span>
      <TackleChips tackle={wave.tackle} empty="No tackle" />
      <ul className="flex-1 border-t border-border-soft pt-1">
        {wave.ships.map((ship) => <LaneShip key={ship.id} ship={ship} />)}
      </ul>
      {!last && <span className="border-t border-border-soft pt-2 text-ui text-tone-orange">{wave.trigger ? `${wave.trigger.name} →` : 'No trigger recorded'}</span>}
    </li>
  );
}

function RowDetail({ site, fleetDps, onGuide }: { site: SiteBrief; fleetDps: number; onGuide: () => void }) {
  return (
    <div className="reveal border-t border-border-soft p-4">
      {site.resources.length > 0 && <Card className="mb-4"><ResourceTable site={site} /></Card>}
      <ol className="grid gap-3 sm:grid-cols-2 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
        {site.waves.map((wave, index) => (
          <WaveLane key={wave.id} wave={wave} last={index === site.waves.length - 1} fleetDps={fleetDps} />
        ))}
      </ol>
      <div className="mt-3 flex justify-end">
        <Button size="sm" onClick={onGuide}>Full guide →</Button>
      </div>
    </div>
  );
}

function ListControls({ group, sort, fleet, onGroup, onSort, onFleet }: { group: SiteGroup; sort: SortKey; fleet: string; onGroup: (group: SiteGroup) => void; onSort: (sort: SortKey) => void; onFleet: (fleet: string) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Tabs className="min-w-0 max-w-full" label="Wormhole class" value={group} onValueChange={(next) => onGroup(next as SiteGroup)} tabs={SITE_GROUPS.map((value) => ({ value, label: value }))} />
        <span className="flex flex-wrap items-center gap-3">
          <span className={eyebrow()}>Your fleet&apos;s DPS</span>
          <SegmentedControl label="Your fleet's DPS" value={fleet} onChange={onFleet} options={FLEET_OPTIONS} />
        </span>
      </div>
      <SegmentedControl
        label="Sort sites"
        value={sort}
        onChange={(next) => onSort(next as SortKey)}
        options={Object.entries(SORTS).map(([value, { label }]) => ({ value, label }))}
        className={cn('self-start', scrollingSegments)}
      />
    </div>
  );
}

function ColumnHead() {
  return (
    <div className={cn('hidden gap-x-6 px-4 lg:grid', ROW_COLUMNS, eyebrow({ size: 'micro' }))}>
      <span>Site</span>
      <span>Height is incoming DPS, width is hit points to clear</span>
      <span className="text-right">Shooting time</span>
      <span className="text-right">Value</span>
    </div>
  );
}

/** Every site as an elevation profile on one shared scale, opening in place into its waves side by side. */
export function ProfileConcept({ sites }: { sites: readonly SiteBrief[] }) {
  const [group, setGroup] = useState<SiteGroup>('C5');
  const [sort, setSort] = useState<SortKey>('pay');
  const [fleet, setFleet] = useState('2000');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const { shownId, open, close } = useSiteView();
  const rows = useMemo(
    () => sites.filter((site) => site.group === group).sort((a, b) => SORTS[sort].read(a) - SORTS[sort].read(b)),
    [sites, group, sort],
  );
  const scale = useMemo(() => profileScale(rows), [rows]);
  const shown = sites.find((site) => site.id === shownId);
  if (shown) return <div><SiteGuide site={shown} sites={sites} backLabel={`${group} sites`} onBack={close} onOpen={open} /></div>;

  return (
    <div className="flex flex-col gap-6">
      <ListControls group={group} sort={sort} fleet={fleet} onGroup={setGroup} onSort={setSort} onFleet={setFleet} />
      <div className="flex flex-col gap-2">
        <ColumnHead />
        {rows.map((site) => (
          <Card key={site.id} className={cn('overflow-hidden', site.id === expandedId && 'border-isk-sub')}>
            <ProfileRow site={site} scale={scale} fleetDps={Number(fleet)} expanded={site.id === expandedId} onToggle={() => setExpandedId(site.id === expandedId ? null : site.id)} />
            {site.id === expandedId && <RowDetail site={site} fleetDps={Number(fleet)} onGuide={() => open(site.id)} />}
          </Card>
        ))}
      </div>
      <p className="text-ui text-muted">Shooting time is hit points divided by your DPS. It leaves out travel, reloads and missed shots.</p>
    </div>
  );
}
