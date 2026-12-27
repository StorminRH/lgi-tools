'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { formatIskShort } from '@/lib/format/isk';
import { orderedResources, peakDps, type TextMatch } from '../site-search';
import type { SiteDetail } from '../types';
import { NpcNameColScope } from './NpcNameColScope';
import { SiteResourcesLive } from './SiteResourcesLive';
import { WaveCard } from './WaveCard';
import { deriveSiteDetailsView } from './site-details-view';

const GAS_WAVE_TIMER = '~20 min after warp-in';

function WaveList({ site, defenders, guide, expanded }: {
  site: SiteDetail;
  defenders: boolean;
  guide: boolean;
  expanded: boolean;
}) {
  const peak = peakDps(site);
  const [shown, setShown] = useState(() => expanded ? site.waves.map(w => w.id) : []);
  const allOpen = shown.length === site.waves.length;
  function toggleAll() {
    setShown(allOpen ? [] : site.waves.map(w => w.id));
  }
  function toggle(id: number, open: boolean) {
    setShown(ids => {
      if (ids.includes(id) === open) return ids;
      return open ? [...ids, id] : ids.filter(n => n !== id);
    });
  }
  const rows = site.waves.map((wave, i) => (
    <WaveCard key={wave.id} wave={wave} open={shown.includes(wave.id)} onOpenChange={open => toggle(wave.id, open)} guide={guide}
      peak={wave.dpsTotal === peak} final={i === site.waves.length - 1} defenders={defenders}
      timer={site.siteType === 'gas' ? GAS_WAVE_TIMER : undefined} />
  ));
  if (!guide) return <NpcNameColScope>{rows}</NpcNameColScope>;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-lead font-semibold text-name">
          {defenders ? 'Site security' : <>Waves <span className="text-ui text-muted">{rows.length}</span></>}
        </h2>
        {rows.length > 1 && (
          <Button variant="bare" className="text-small text-isk" onClick={toggleAll}>
            {allOpen ? '⌃ Collapse all' : '⌄ Expand all'}
          </Button>
        )}
      </div>
      <Card className="overflow-hidden"><NpcNameColScope>{rows}</NpcNameColScope></Card>
    </div>
  );
}

export function SiteDetailsBody({ site, guide = false, expanded = false, matches, table = false }: {
  site: SiteDetail;
  guide?: boolean;
  expanded?: boolean;
  matches?: TextMatch;
  table?: boolean;
}) {
  const view = deriveSiteDetailsView(site);
  const resources = orderedResources(site, matches);
  // The header already totals gas and ore; for the other types it shows blue loot.
  const materials = (
    <SiteResourcesLive resources={resources} siteType={site.siteType} matches={matches}
      guide={guide} footerLabel={table || view.isWaveDriven ? view.footerLabel : undefined} />
  );
  return (
    <>
      {view.hasWaves ? (
        // The key applies a changed Detail mode to a card that is already open.
        <WaveList key={String(expanded)} site={site} defenders={!view.isWaveDriven} guide={guide} expanded={guide || expanded} />
      ) : <p className="p-4 text-ui text-muted">No waves recorded</p>}
      {resources.length > 0 && (guide ? (
        <section className="mt-5">
          <h2 className="mb-2 text-lead font-semibold text-name">{view.sectionLabel}</h2>
          <Card className="overflow-hidden">
            {materials}
            <div className="flex justify-between gap-2 border-t border-border px-4 py-3 text-ui">
              <span>Defender blue loot <small className="block text-muted">Separate from the resource estimate</small></span>
              <span className="font-data text-isk">{formatIskShort(site.blueLootIsk, { unit: true })}</span>
            </div>
          </Card>
        </section>
      ) : materials)}
      {guide && <p className="mt-3 text-small text-muted">Distances show orbit range. DPS and capacitor drain are totals for each ship group. Peak DPS includes optional ships.</p>}
    </>
  );
}
