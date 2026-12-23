'use client';

import { Activity, useLayoutEffect, useMemo, useRef, useState, ViewTransition } from 'react';
import { OVERVIEW_MOTION } from '@/components/composition/board/board-motion';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/components/ui/cn';
import { SitesFilterLayout, SitesResults } from '@/features/wormhole-sites/components/SitesFilterLayout';
import { siteClassSet } from '@/features/wormhole-sites/site-filter';
import type { WormholeClass } from '@/features/wormhole-sites/types';
import { formatIskShort } from '@/lib/format/isk';
import { formatQuantity } from '@/lib/format/number';
import { type ProfileScale, profileScale, RunProfile, SitePortrait, SiteTags, TackleChips, triggerText } from './parts';
import { shortEhp, SITE_GROUPS, type SiteBrief, type SiteGroup, type WaveBrief } from './site-brief';
import { SiteGuide, siteTransitionName } from './SiteGuide';
import { useSiteView } from './use-site-view';

function QuickWave({ wave }: { wave: WaveBrief }) {
  return (
    <li className="border-t border-border-soft px-4 py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-ui font-semibold text-name">{wave.label}</span>
        <span className="font-data text-ui tabular-nums text-text">{formatQuantity(wave.dps)} DPS · {shortEhp(wave.ehp)}</span>
      </div>
      <p className="mt-1 text-ui text-muted">
        {wave.ships.map((ship) => `${ship.quantity}× ${ship.name}${ship.optional ? ' (optional)' : ''}`).join(', ')}
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <TackleChips tackle={wave.tackle} empty="No tackle" />
        {wave.trigger && <span className="text-ui text-tone-orange">▼ {triggerText(wave.trigger)}</span>}
      </div>
    </li>
  );
}

function WaveStrip({ site, scale }: { site: SiteBrief; scale: ProfileScale }) {
  return (
    <div className="px-4 pb-3">
      <RunProfile site={site} scale={scale} even className="h-10" />
      <div className="mt-1.5 flex font-data text-micro tabular-nums text-muted">
        {site.waves.map((wave) => (
          <span key={wave.id} className={cn('flex-1', wave === site.peak && 'text-name')}>
            {wave.label.replace('Wave ', 'W')} {formatQuantity(wave.dps)} DPS
          </span>
        ))}
      </div>
    </div>
  );
}

function CardHead({ site }: { site: SiteBrief }) {
  return (
    <div className="flex items-start gap-3.5 px-4 pb-3 pt-4">
      <ViewTransition name={siteTransitionName(site.id)} share="morph" default="none">
        <SitePortrait image={site.image} size={56} />
      </ViewTransition>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="text-lead font-bold leading-tight tracking-optical text-name">{site.name}</span>
        <SiteTags site={site} />
      </div>
      <div className="shrink-0 text-right font-data tabular-nums">
        <div className="text-lead font-semibold leading-tight text-isk">{formatIskShort(site.value)}</div>
        <div className="mt-1 text-micro text-muted">{site.waveDriven ? `${formatQuantity(site.iskPerEhp)} ISK/EHP` : 'ISK in site'}</div>
      </div>
    </div>
  );
}

function SmartCard({ site, scale, onOpen }: { site: SiteBrief; scale: ProfileScale; onOpen: (id: number) => void }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <Card hover className="overflow-hidden">
      <CardHead site={site} />
      {!site.waveDriven && (
        <p className="px-4 pb-3 text-ui text-text">{site.resources.map((resource) => resource.resourceName).join(', ')}</p>
      )}
      {site.waves.length === 1 && (
        <p className="px-4 pb-3 font-data text-ui tabular-nums text-muted">Defenders: {formatQuantity(site.peak?.dps ?? 0)} DPS, {shortEhp(site.ehp)} EHP</p>
      )}
      {site.waves.length > 1 && <WaveStrip site={site} scale={scale} />}
      <div className="flex min-h-11 items-center border-t border-border-soft px-4 py-2"><TackleChips tackle={site.tackle} /></div>
      {expanded && <ul className="bg-bg-deep/40">{site.waves.map((wave) => <QuickWave key={wave.id} wave={wave} />)}</ul>}
      <div className="flex items-center justify-between border-t border-border-soft px-2 py-1.5">
        <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Hide waves' : 'Waves and triggers'} <span aria-hidden>{expanded ? '▴' : '▾'}</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onOpen(site.id)} data-open-guide={site.id}>
          Full guide <span aria-hidden>→</span>
        </Button>
      </div>
    </Card>
  );
}

function filterMeta(site: SiteBrief) {
  const cls = site.type !== 'gas' && site.group !== 'Ore' ? (site.group as WormholeClass) : null;
  return { id: site.id, type: site.type, clsSet: siteClassSet({ name: site.name, siteType: site.type, wormholeClass: cls }) };
}

/** Today's cards with more on the face, and a guide that opens over the list without leaving it. */
export function CardsConcept({ sites }: { sites: readonly SiteBrief[] }) {
  const { shownId, open, close } = useSiteView();
  const scroll = useRef(0);
  // Bars are drawn to each class's own scale, so sites in one class compare.
  const scales = useMemo(
    () => Object.fromEntries(SITE_GROUPS.map((group) => [group, profileScale(sites.filter((site) => site.group === group))])) as Record<SiteGroup, ProfileScale>,
    [sites],
  );
  const shown = sites.find((site) => site.id === shownId);
  const isOpen = shown !== undefined;

  useLayoutEffect(() => {
    window.scrollTo({ top: isOpen ? 0 : scroll.current, behavior: 'instant' });
  }, [isOpen]);

  const openGuide = (id: number) => {
    if (!isOpen) scroll.current = window.scrollY;
    open(id);
  };

  return (
    <div>
      {shown && <SiteGuide site={shown} sites={sites} backLabel="All sites" onBack={close} onOpen={openGuide} />}
      <Activity mode={isOpen ? 'hidden' : 'visible'}>
        <ViewTransition {...OVERVIEW_MOTION} default="none">
          <div>
            <SitesFilterLayout sites={sites.map(filterMeta)} total={sites.length} tools={<span className="text-ui text-muted">Bars show DPS per wave, scaled within each class</span>}>
              <SitesResults
                table={null}
                cards={sites.map((site) => ({ meta: filterMeta(site), node: <SmartCard key={site.id} site={site} scale={scales[site.group]} onOpen={openGuide} /> }))}
              />
            </SitesFilterLayout>
          </div>
        </ViewTransition>
      </Activity>
    </div>
  );
}
