import { ViewTransition } from 'react';
import { CollapsibleFold } from '@/components/ui/collapsible';
import { useStyleProperty } from '@/components/ui/use-style-ref';
import { Pill } from '@/components/ui/pill';
import { pageTitle } from '@/components/ui/type-roles';
import { formatQuantity } from '@/lib/format/number';
import { orderedResources, type TextMatch } from '../site-search';
import type { SiteDetail, SiteResource } from '../types';
import { EwarRow } from './EwarRow';
import { SiteHeaderTotal } from './SiteResourcesLive';
import { SiteShipClasses } from './SiteShipClasses';
import { deriveSiteCardHeaderView } from './site-card-header-view';

function Materials({ resources, matches }: { resources: SiteResource[]; matches?: TextMatch }) {
  return (
    <CollapsibleFold className="text-small text-muted [--fold-gap:0.5rem]">
      {resources.slice(0, 2).map((r, index) => (
        <span key={r.id}>
          {index > 0 && ' · '}
          <span className={matches?.(r.resourceName) ? 'text-isk' : undefined}>
            {r.resourceName}
          </span>
        </span>
      ))}
      {resources.length > 2 && <span className="ml-2 text-faint">+{resources.length - 2} more</span>}
    </CollapsibleFold>
  );
}

function DamageBar({ damage, peak }: { damage: number; peak: number }) {
  const ref = useStyleProperty<HTMLSpanElement>('height', 100 * damage / (peak || 1) + '%');
  return <span ref={ref} className={damage === peak ? 'w-1 rounded-t-sm bg-tone-orange' : 'w-1 rounded-t-sm bg-faint'} />;
}

function CombatStats({ site, peak, ehp }: { site: SiteDetail; peak: number; ehp: number }) {
  return (
    <>
      <span className="inline-flex h-4 items-end gap-0.5" aria-hidden>
        {site.waves.map(wave => (
          <DamageBar key={wave.id} damage={wave.dpsTotal} peak={peak} />
        ))}
      </span>
      <span><b className="text-name">{formatQuantity(peak)}</b> peak DPS</span>
      <span className="border-l border-border pl-2">{formatQuantity(ehp)}k EHP</span>
    </>
  );
}

function SiteIdentity({ site, resources, view, guide, compact }: {
  site: SiteDetail;
  resources: SiteResource[];
  view: ReturnType<typeof deriveSiteCardHeaderView>;
  guide: boolean;
  compact: boolean;
}) {
  const pill = view.classPill && <Pill tone={view.classPill.tone} size="sm">{view.classPill.label}</Pill>;
  const signature = site.signatureLabel.toLowerCase().includes(view.type.toLowerCase())
    ? site.signatureLabel
    : view.type + ' · ' + site.signatureLabel;
  return (
    <span className="flex w-full items-start justify-between gap-2">
      <span className={guide ? 'min-w-0' : 'flex min-w-0 items-start gap-2'}>
        {guide ? <span className="mb-2 flex items-center gap-2 text-small text-muted">{pill}{signature}</span> : pill}
        <ViewTransition name={compact || guide ? 'wh-site-' + site.id : undefined} share="morph" default="none">
          <span className={guide ? pageTitle({ size: 'hero', className: 'block w-fit' }) : 'block text-lead leading-tight font-semibold text-name'}>
            {site.name}
          </span>
        </ViewTransition>
      </span>
      <span className="shrink-0 whitespace-nowrap text-right font-data text-ui font-semibold text-isk sm:text-nav">
        {guide && <span className="mb-1 block font-ui text-small font-normal text-muted">{view.isWaveDriven ? 'Blue loot' : 'Resource estimate'}</span>}
        {view.isWaveDriven ? view.waveValue : <SiteHeaderTotal resources={resources} />}
      </span>
    </span>
  );
}

export function SiteCardHeader({ site, guide = false, compact = false, matches }: {
  site: SiteDetail;
  guide?: boolean;
  compact?: boolean;
  matches?: TextMatch;
}) {
  const resources = orderedResources(site, matches);
  const view = deriveSiteCardHeaderView(site, resources);
  return (
    <>
      <SiteIdentity site={site} resources={resources} view={view} guide={guide} compact={compact} />
      <span className="flex w-full flex-wrap items-center gap-2 text-small text-muted">
        {view.isWaveDriven ? <CombatStats site={site} peak={view.peak} ehp={view.ehp} /> : (
          <>
            <span>{formatQuantity(view.volume)} m³</span>
            {compact && <span data-summary-only>· {formatQuantity(view.peak)} DPS</span>}
            {guide && <span>· {view.defenders} defenders</span>}
          </>
        )}
        <SiteShipClasses site={site} />
      </span>
      {compact && !view.isWaveDriven && <Materials resources={resources} matches={matches} />}
      {compact && (
        <CollapsibleFold className="w-full [--fold-gap:0.5rem]">
          {/* As tall without a pill as with one, so the cards of a row line up. */}
          <span className="flex min-h-6 items-center">
            <EwarRow npcs={site.waves.flatMap(w => w.npcs)} peakWaves={view.isWaveDriven ? site.waves : undefined} />
          </span>
        </CollapsibleFold>
      )}
    </>
  );
}
