'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/components/ui/cn';
import { Dialog, DialogHeader } from '@/components/ui/dialog';
import { SegmentedControl } from '@/components/ui/segmented';
import { StaticTable, type StaticTableColumn } from '@/components/ui/static-table';
import { eyebrow } from '@/components/ui/type-roles';
import { SITE_TYPE_LABEL } from '@/features/wormhole-sites/components/wormhole-styles';
import { WORMHOLE_CLASSES } from '@/features/wormhole-sites/site-taxonomy';
import type { SiteType } from '@/features/wormhole-sites/types';
import { formatIskShort } from '@/lib/format/isk';
import { formatQuantity } from '@/lib/format/number';
import { Figure, profileScale, ResourceTable, RunProfile, scrollingSegments, SitePortrait, SiteTags, TackleChips, triggerText, useHeat } from './parts';
import { shortEhp, type SiteBrief } from './site-brief';
import { SiteGuide } from './SiteGuide';
import { useSiteView } from './use-site-view';

interface Lens {
  label: string;
  tone: 'pay' | 'danger';
  read: (site: SiteBrief) => number;
  format: (value: number) => string;
}

const ships = (count: number) => (count === 0 ? 'none' : `${count}`);

const LENSES = {
  value: { label: 'Value', tone: 'pay', read: (site) => site.value, format: (value) => formatIskShort(value) },
  rate: { label: 'ISK per EHP', tone: 'pay', read: (site) => site.iskPerEhp, format: formatQuantity },
  dps: { label: 'Peak DPS', tone: 'danger', read: (site) => site.peak?.dps ?? 0, format: formatQuantity },
  scram: { label: 'Scrams', tone: 'danger', read: (site) => site.tackle.scram, format: ships },
  drain: { label: 'Neuts', tone: 'danger', read: (site) => site.tackle.drain, format: (value) => (value === 0 ? 'none' : `${formatQuantity(value)} GJ/s`) },
} satisfies Record<string, Lens>;
type LensKey = keyof typeof LENSES;

const HEAT = {
  pay: 'bg-[color-mix(in_oklab,var(--color-isk)_var(--heat),transparent)]',
  danger: 'bg-[color-mix(in_oklab,var(--color-hostile)_var(--heat),transparent)]',
};
const MAX_COMPARED = 3;

function Tile({ site, lens, max, selected, pinned, onSelect }: { site: SiteBrief; lens: Lens; max: number; selected: boolean; pinned: boolean; onSelect: () => void }) {
  const value = lens.read(site);
  const heat = useHeat<HTMLButtonElement>(max === 0 ? 0 : value / max);
  return (
    <Button
      ref={heat}
      variant="bare"
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'relative h-[4.75rem] w-full flex-col !items-start justify-between rounded-ctl border p-2 text-left transition-colors duration-panel hover:border-border-active',
        HEAT[lens.tone],
        selected ? 'border-name' : 'border-border-soft',
      )}
    >
      <span className="line-clamp-2 text-caption font-medium leading-tight text-name">{site.name}</span>
      <span className="flex w-full items-baseline justify-between font-data text-ui font-semibold tabular-nums text-name">
        {lens.format(value)}
        {pinned && <span className="text-micro text-isk">pinned</span>}
      </span>
    </Button>
  );
}

interface GridProps {
  sites: readonly SiteBrief[];
  lens: Lens;
  selectedId: number;
  pinned: readonly number[];
  onSelect: (id: number) => void;
}

function Tiles({ sites, pool, lens, selectedId, pinned, onSelect }: GridProps & { pool: readonly SiteBrief[] }) {
  const max = Math.max(0, ...pool.map(lens.read));
  return sites.map((site) => (
    <Tile key={site.id} site={site} lens={lens} max={max} selected={site.id === selectedId} pinned={pinned.includes(site.id)} onSelect={() => onSelect(site.id)} />
  ));
}

const SLEEPER_TYPES: readonly SiteType[] = ['combat', 'relic', 'data'];

/** Classes across, site types down: every Sleeper site at once. */
function SleeperGrid(props: GridProps) {
  const pool = props.sites.filter((site) => site.waveDriven);
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <div className="grid min-w-[46rem] grid-cols-[3.5rem_repeat(6,minmax(0,1fr))] gap-x-2 gap-y-3">
        <span />
        {WORMHOLE_CLASSES.map((cls) => <span key={cls} className="text-center font-display text-h3 font-bold text-name">{cls}</span>)}
        {SLEEPER_TYPES.map((type) => (
          <div key={type} className="contents">
            <span className={cn(eyebrow({ size: 'micro' }), 'pt-2')}>{SITE_TYPE_LABEL[type]}</span>
            {WORMHOLE_CLASSES.map((cls) => (
              <div key={cls} className="flex flex-col gap-1.5">
                <Tiles {...props} pool={pool} sites={pool.filter((site) => site.group === cls && site.type === type)} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function HarvestGrid(props: GridProps) {
  const pool = props.sites.filter((site) => !site.waveDriven);
  return (['Gas', 'Ore'] as const).map((group) => (
    <section key={group} className="flex flex-col gap-2">
      <h2 className={eyebrow({ size: 'micro' })}>{group} sites</h2>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 xl:grid-cols-6">
        <Tiles {...props} pool={pool} sites={pool.filter((site) => site.group === group)} />
      </div>
    </section>
  ));
}

function InspectorWaves({ site }: { site: SiteBrief }) {
  return (
    <ul>
      {site.waves.map((wave) => (
        <li key={wave.id} className="flex flex-col gap-1 border-t border-border-soft px-4 py-2.5">
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-ui font-semibold text-name">{wave.label}</span>
            <span className="font-data text-ui tabular-nums text-text">{formatQuantity(wave.dps)} DPS</span>
          </span>
          <TackleChips tackle={wave.tackle} empty="No tackle" />
          {wave.trigger && <span className="text-ui text-tone-orange">▼ {triggerText(wave.trigger)}</span>}
        </li>
      ))}
    </ul>
  );
}

function Inspector({ site, pinned, full, onPin, onGuide }: { site: SiteBrief; pinned: boolean; full: boolean; onPin: () => void; onGuide: () => void }) {
  return (
    <Card as="section" aria-label={`${site.name} summary`} className="overflow-hidden lg:sticky lg:top-24">
      <div className="flex items-center gap-3.5 p-4">
        <SitePortrait image={site.image} size={72} />
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="font-display text-h3 font-bold leading-tight text-name">{site.name}</h2>
          <SiteTags site={site} />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3 px-4 pb-4">
        <Figure label="Value" tone="text-isk">{formatIskShort(site.value)}</Figure>
        <Figure label="Peak DPS">{formatQuantity(site.peak?.dps ?? 0)}</Figure>
        <Figure label="EHP">{shortEhp(site.ehp)}</Figure>
      </div>
      {site.waves.length > 1 && <div className="px-4 pb-4"><RunProfile site={site} scale={profileScale([site])} className="h-12" /></div>}
      {site.resources.length > 0 && <div className="border-t border-border-soft"><ResourceTable site={site} /></div>}
      <InspectorWaves site={site} />
      <div className="flex items-center justify-between gap-2 border-t border-border-soft p-3">
        <Button variant="ghost" size="sm" onClick={onPin} disabled={full && !pinned}>{pinned ? 'Unpin' : 'Pin to compare'}</Button>
        <Button size="sm" onClick={onGuide}>Full guide →</Button>
      </div>
    </Card>
  );
}

const COMPARE_ROWS: readonly { key: string; label: string; render: (site: SiteBrief) => React.ReactNode }[] = [
  { key: 'value', label: 'Value', render: (site) => <span className="font-data text-isk">{formatIskShort(site.value)} ISK</span> },
  { key: 'rate', label: 'ISK per EHP', render: (site) => <span className="font-data">{formatQuantity(site.iskPerEhp)}</span> },
  { key: 'dps', label: 'Peak DPS', render: (site) => <span className="font-data">{formatQuantity(site.peak?.dps ?? 0)}</span> },
  { key: 'ehp', label: 'Total EHP', render: (site) => <span className="font-data">{shortEhp(site.ehp)}</span> },
  { key: 'waves', label: 'Waves', render: (site) => <span className="font-data">{site.waves.length}</span> },
  { key: 'tackle', label: 'Most in one wave', render: (site) => <TackleChips tackle={site.tackle} /> },
];

function CompareDialog({ sites, open, onOpenChange }: { sites: readonly SiteBrief[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const titleId = useId();
  const scale = profileScale(sites);
  const columns: StaticTableColumn<(typeof COMPARE_ROWS)[number]>[] = [
    { key: 'label', label: '', rowHeader: true, className: 'w-36 text-muted', render: (row) => row.label },
    ...sites.map((site) => ({
      key: String(site.id),
      label: (
        <span className="flex flex-col gap-3 pb-2">
          <span className="flex items-center gap-3">
            <SitePortrait image={site.image} size={56} />
            <span className="font-display text-h3 font-bold leading-tight text-name">{site.name}</span>
          </span>
          <RunProfile site={site} scale={scale} className="h-16" />
        </span>
      ),
      render: (row: (typeof COMPARE_ROWS)[number]) => <span className="text-name">{row.render(site)}</span>,
    })),
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange} labelledBy={titleId} className="w-[min(64rem,calc(100vw-2rem))]">
      <DialogHeader titleId={titleId} title="Compare sites" description="Profiles share one scale." closeLabel="Close" />
      <div className="max-h-[75dvh] overflow-auto px-4 pb-4">
        <StaticTable ariaLabel="Site comparison" columns={columns} rows={COMPARE_ROWS} getRowKey={(row) => row.key} className="min-w-[40rem] table-fixed" />
      </div>
    </Dialog>
  );
}

/** Every site on one screen, shaded by the question being asked, beside a summary of the one selected. */
export function MatrixConcept({ sites }: { sites: readonly SiteBrief[] }) {
  const [lensKey, setLensKey] = useState<LensKey>('value');
  const [selectedId, setSelectedId] = useState(33);
  const [pinned, setPinned] = useState<number[]>([]);
  const [comparing, setComparing] = useState(false);
  const { shownId, open, close } = useSiteView();
  const shown = sites.find((site) => site.id === shownId);
  const selected = sites.find((site) => site.id === selectedId) ?? sites[0];
  if (shown) return <div><SiteGuide site={shown} sites={sites} backLabel="All sites" onBack={close} onOpen={open} /></div>;
  if (!selected) return null;

  const isPinned = pinned.includes(selected.id);
  const togglePin = () => setPinned(isPinned ? pinned.filter((id) => id !== selected.id) : [...pinned, selected.id]);
  const grid = { sites, lens: LENSES[lensKey], selectedId: selected.id, pinned, onSelect: setSelectedId };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <span className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
          <span className={eyebrow()}>Shade by</span>
          <SegmentedControl label="Shade by" value={lensKey} onChange={(next) => setLensKey(next as LensKey)} options={Object.entries(LENSES).map(([value, { label }]) => ({ value, label }))} className={scrollingSegments} />
        </span>
        <Button variant="primary" size="sm" disabled={pinned.length < 2} onClick={() => setComparing(true)}>
          {pinned.length < 2 ? 'Pin 2 or 3 sites to compare' : `Compare ${pinned.length} sites`}
        </Button>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <SleeperGrid {...grid} />
          <HarvestGrid {...grid} />
        </div>
        <Inspector site={selected} pinned={isPinned} full={pinned.length >= MAX_COMPARED} onPin={togglePin} onGuide={() => open(selected.id)} />
      </div>
      <CompareDialog sites={pinned.flatMap((id) => sites.find((site) => site.id === id) ?? [])} open={comparing} onOpenChange={setComparing} />
    </div>
  );
}
