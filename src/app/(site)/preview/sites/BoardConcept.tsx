'use client';

import { addTransitionType, type ReactNode, startTransition, useState, ViewTransition } from 'react';
import { FOCUS_OVERVIEW_GRID, PortraitRail } from '@/components/composition/board/focus-rail';
import { TypeIcon } from '@/components/type-icon';
import { Button } from '@/components/ui/button';
import { cn } from '@/components/ui/cn';
import { SectionPanel } from '@/components/ui/section-panel';
import { Tabs } from '@/components/ui/tabs';
import { eyebrow, pageTitle } from '@/components/ui/type-roles';
import { SITE_TYPE_LABEL } from '@/features/wormhole-sites/components/wormhole-styles';
import { SITE_TYPE_DISPLAY_ORDER } from '@/features/wormhole-sites/site-type';
import { formatIskShort } from '@/lib/format/isk';
import { formatQuantity } from '@/lib/format/number';
import { Figure, profileScale, ResourceTable, RunProfile, SitePortrait, SiteTags, TackleChips, triggerText, WaveSequence } from './parts';
import { Briefing, PilotNotes, RelatedSites } from './SiteGuide';
import { groupRank, shortEhp, SITE_GROUPS, type ShipBrief, type SiteBrief, type SiteGroup } from './site-brief';

const SECTION_MOTION = { 'industry-tab': 'industry-section', default: 'none' };

function RailSite({ site, selected, onSelect }: { site: SiteBrief; selected: boolean; onSelect: () => void }) {
  return (
    <Button
      variant="bare"
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      className="group w-20 shrink-0 flex-col gap-1.5 rounded-card text-center lg:w-full lg:flex-row lg:gap-3 lg:text-left"
    >
      <SitePortrait
        image={site.image}
        size={56}
        className={cn('transition-[box-shadow,opacity] duration-300 group-hover:opacity-100 group-hover:shadow-cta-glow', selected ? 'border-isk shadow-cta-glow' : 'opacity-60')}
      />
      <span className="flex w-full min-w-0 flex-col">
        <span className={cn('line-clamp-2 text-micro font-semibold leading-tight transition-colors group-hover:text-isk-bright lg:text-ui', selected ? 'text-isk' : 'text-name')}>
          {site.name}
        </span>
        <span className="hidden font-data text-micro tabular-nums text-muted lg:block">
          {formatIskShort(site.value)} · {formatQuantity(site.peak?.dps ?? 0)} DPS
        </span>
      </span>
    </Button>
  );
}

function SiteRail({ sites, selectedId, onSelect }: { sites: readonly SiteBrief[]; selectedId: number; onSelect: (id: number) => void }) {
  return (
    <PortraitRail label="Sites">
      {SITE_TYPE_DISPLAY_ORDER.map((type) => {
        const rows = sites.filter((site) => site.type === type);
        if (rows.length === 0) return null;
        return (
          <div key={type} className="flex gap-4 lg:flex-col lg:gap-3.5">
            <div className={cn(eyebrow({ size: 'micro' }), 'hidden lg:block')}>{SITE_TYPE_LABEL[type]}</div>
            {rows.map((site) => (
              <RailSite key={site.id} site={site} selected={site.id === selectedId} onSelect={() => onSelect(site.id)} />
            ))}
          </div>
        );
      })}
    </PortraitRail>
  );
}

function SheetHeader({ site, sites }: { site: SiteBrief; sites: readonly SiteBrief[] }) {
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-5">
      <SitePortrait image={site.image} size={160} className="shadow-cta-glow max-sm:size-20" />
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex flex-col gap-2.5">
          <h1 className={pageTitle()}>{site.name}</h1>
          <SiteTags site={site} />
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-3">
          <Figure label={site.waveDriven ? 'Blue loot' : 'Resources'} tone="text-isk" note={groupRank(site, sites, (peer) => peer.value)}>
            {formatIskShort(site.value)}
          </Figure>
          <Figure label="Peak DPS" note={groupRank(site, sites, (peer) => peer.peak?.dps ?? 0)}>
            {formatQuantity(site.peak?.dps ?? 0)}
          </Figure>
          <Figure label="Total EHP" note={groupRank(site, sites, (peer) => peer.ehp)}>
            {shortEhp(site.ehp)}
          </Figure>
          {site.waveDriven && (
            <Figure label="ISK per EHP" note={groupRank(site, sites, (peer) => peer.iskPerEhp)}>
              {formatQuantity(site.iskPerEhp)}
            </Figure>
          )}
        </div>
      </div>
    </header>
  );
}

/** Each hull once, with how many of it the whole site fields. */
function shipRoster(site: SiteBrief): ShipBrief[] {
  const byType = new Map<number, ShipBrief>();
  for (const ship of site.waves.flatMap((wave) => wave.ships)) {
    const seen = byType.get(ship.typeId);
    byType.set(ship.typeId, { ...ship, quantity: ship.quantity + (seen?.quantity ?? 0) });
  }
  return [...byType.values()].sort((a, b) => b.dps - a.dps);
}

function RosterPanel({ site }: { site: SiteBrief }) {
  return (
    <SectionPanel title="Ships you will face" meta="DPS each">
      <ul className="grid gap-x-4 px-4 py-2 sm:grid-cols-2">
        {shipRoster(site).map((ship) => (
          <li key={ship.typeId} className="flex min-w-0 items-center gap-3 py-1.5">
            <TypeIcon typeId={ship.typeId} size={32} alt="" mono={ship.name} className="rounded-ctl" />
            <span className="min-w-0 flex-1 truncate text-ui text-name">
              <span className="font-data tabular-nums text-muted">{ship.quantity}×</span> {ship.name}
            </span>
            <span className="font-data text-ui tabular-nums text-text">{formatQuantity(ship.dps)}</span>
          </li>
        ))}
      </ul>
    </SectionPanel>
  );
}

function PressurePanel({ site }: { site: SiteBrief }) {
  return (
    <SectionPanel title={site.waveDriven ? 'Pressure by wave' : 'Defenders'} meta={site.waves.length > 1 ? 'Height is DPS, width is EHP' : undefined}>
      {site.waves.length > 1 && (
        <div className="px-4 pt-5">
          <RunProfile site={site} scale={profileScale([site])} className="h-20" />
        </div>
      )}
      <ul className="px-4 py-2">
        {site.waves.map((wave) => (
          <li key={wave.id} className="flex flex-col gap-1.5 border-b border-border-soft py-2.5 last:border-b-0">
            <span className="flex items-baseline gap-3">
              <span className="w-20 text-nav font-semibold text-name">{wave.label}</span>
              <span className="font-data text-ui tabular-nums text-text">{formatQuantity(wave.dps)} DPS</span>
              <span className="font-data text-ui tabular-nums text-muted">{shortEhp(wave.ehp)} EHP</span>
            </span>
            <TackleChips tackle={wave.tackle} empty="No tackle" />
            {wave.trigger && <span className="text-ui text-muted">Trigger: <span className="text-tone-orange">{triggerText(wave.trigger)}</span></span>}
          </li>
        ))}
      </ul>
    </SectionPanel>
  );
}

function Overview({ site }: { site: SiteBrief }) {
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4">
        {site.resources.length > 0 && <SectionPanel title="Resources"><ResourceTable site={site} /></SectionPanel>}
        {site.waves.length > 0 && <PressurePanel site={site} />}
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <SectionPanel title="Briefing">
          <div className="px-4 py-4"><Briefing site={site} /></div>
        </SectionPanel>
        {site.waves.length > 0 && <RosterPanel site={site} />}
      </div>
    </div>
  );
}

type SheetTab = 'overview' | 'waves' | 'guide';

function sheetBody(tab: SheetTab, site: SiteBrief, sites: readonly SiteBrief[], onOpen: (id: number) => void): ReactNode {
  if (tab === 'waves') return <WaveSequence waves={site.waves} />;
  if (tab === 'guide') return <div className="flex flex-col gap-5"><PilotNotes /><RelatedSites site={site} sites={sites} onOpen={onOpen} /></div>;
  return <Overview site={site} />;
}

const SHEET_TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'waves', label: 'Waves and triggers' },
  { value: 'guide', label: 'Notes and related' },
];

function withMotion(update: () => void) {
  startTransition(() => {
    addTransitionType('industry-tab');
    update();
  });
}

/** Detailed by default: a class tab, a rail of its sites, and one sheet always open. */
export function BoardConcept({ sites }: { sites: readonly SiteBrief[] }) {
  const [group, setGroup] = useState<SiteGroup>('C5');
  const [picked, setPicked] = useState<number | null>(null);
  const [tab, setTab] = useState<SheetTab>('overview');
  const inGroup = sites.filter((site) => site.group === group);
  const byRail = [...inGroup].sort((a, b) => SITE_TYPE_DISPLAY_ORDER.indexOf(a.type) - SITE_TYPE_DISPLAY_ORDER.indexOf(b.type));
  const site = inGroup.find((candidate) => candidate.id === picked) ?? byRail[0];
  if (!site) return null;
  const select = (id: number) => withMotion(() => setPicked(id));

  return (
    <div className="flex flex-col gap-7">
      <Tabs
        label="Wormhole class"
        value={group}
        onValueChange={(next) => withMotion(() => { setGroup(next as SiteGroup); setPicked(null); })}
        tabs={SITE_GROUPS.map((value) => ({ value, label: value }))}
      />
      <div className={FOCUS_OVERVIEW_GRID}>
        <SiteRail sites={inGroup} selectedId={site.id} onSelect={select} />
        <ViewTransition key={site.id} enter={SECTION_MOTION} exit={SECTION_MOTION} default="none">
          <div role="article" aria-label={site.name} className="flex min-w-0 flex-col gap-6">
            <SheetHeader site={site} sites={sites} />
            <div>
              <Tabs label="Site details" value={tab} onValueChange={(next) => setTab(next as SheetTab)} tabs={SHEET_TABS} />
              <div className="mt-4">{sheetBody(tab, site, sites, select)}</div>
            </div>
          </div>
        </ViewTransition>
      </div>
    </div>
  );
}
