'use client';

import type { ReactNode } from 'react';
import { EveImage } from '@/components/eve-image';
import { TypeIcon } from '@/components/type-icon';
import { Card } from '@/components/ui/card';
import { cn } from '@/components/ui/cn';
import { Pill } from '@/components/ui/pill';
import { ProgressBar } from '@/components/ui/progress-bar';
import { dataLabel, eyebrow } from '@/components/ui/type-roles';
import { useStyleProperty } from '@/components/ui/use-style-ref';
import {
  EWAR_LABEL,
  EWAR_TONE,
  SITE_TYPE_LABEL,
  SITE_TYPE_TONE,
  TRIGGER_TONE,
} from '@/features/wormhole-sites/components/wormhole-styles';
import type { EwarKey } from '@/features/wormhole-sites/ewar';
import { eveImageSrc } from '@/lib/eve-image';
import { formatIskShort } from '@/lib/format/isk';
import { formatQuantity } from '@/lib/format/number';
import { shortEhp, shortRange, type ShipBrief, type SiteBrief, type SiteImage, type Tackle, type WaveBrief } from './site-brief';

const PORTRAIT_SIZE = {
  40: 'size-10',
  56: 'size-14',
  72: 'size-18',
  112: 'size-28',
  160: 'size-40',
} as const;

/** A site's face: its toughest Sleeper, or the richest thing to harvest. */
export function SitePortrait({ image, size, className }: { image: SiteImage | null; size: keyof typeof PORTRAIT_SIZE; className?: string }) {
  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border-active bg-surface-sunk',
        PORTRAIT_SIZE[size],
        className,
      )}
    >
      {image && (
        <EveImage
          source="eve"
          family={image.hull ? 'type-render' : 'type-icon'}
          src={eveImageSrc(image.hull ? 'type-render' : 'type-icon', image.typeId)}
          alt=""
          width={size}
          height={size}
          className={image.hull ? 'size-full scale-110 object-cover' : 'size-3/5 object-contain'}
        />
      )}
    </span>
  );
}

export function SiteTags({ site }: { site: SiteBrief }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {site.classPill && <Pill tone={site.classPill.tone}>{site.classPill.label}</Pill>}
      <Pill tone={SITE_TYPE_TONE[site.type]}>{SITE_TYPE_LABEL[site.type]}</Pill>
    </span>
  );
}

/** Lets a long segmented control scroll sideways on a phone instead of wrapping its labels. */
export const scrollingSegments = 'max-w-full overflow-x-auto [&_button]:shrink-0 [&_button]:whitespace-nowrap';

const EFFECTS: readonly EwarKey[] = ['scram', 'web', 'neut', 'rr'];

function effectText(key: EwarKey, tackle: Tackle): string {
  return key === 'neut' ? `${EWAR_LABEL[key]} ${formatQuantity(tackle.drain)} GJ/s` : `${EWAR_LABEL[key]} ×${tackle[key]}`;
}

/** The effects a wave or site fields, counted in ships; drain is in GJ/s. */
export function TackleChips({ tackle, empty = 'No scrams, webs or neuts' }: { tackle: Tackle; empty?: string }) {
  const active = EFFECTS.filter((key) => tackle[key] > 0);
  if (active.length === 0) return <span className="text-ui text-muted">{empty}</span>;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {active.map((key) => (
        <Pill key={key} tone={EWAR_TONE[key]} className="tabular-nums">
          {effectText(key, tackle)}
        </Pill>
      ))}
    </span>
  );
}

export interface ProfileScale {
  dps: number;
  ehp: number;
}

/** The scale one set of sites shares, so their profiles can be compared by eye. */
export function profileScale(sites: readonly SiteBrief[]): ProfileScale {
  return {
    dps: Math.max(1, ...sites.map((site) => site.peak?.dps ?? 0), ...sites.flatMap((s) => s.waves.map((w) => w.dps + w.optionalDps))),
    ehp: Math.max(1, ...sites.map((site) => site.ehp)),
  };
}

interface ProfileStep {
  wave: WaveBrief;
  x: number;
  width: number;
  height: number;
  extra: number;
}

function profileSteps(site: SiteBrief, scale: ProfileScale, even: boolean): ProfileStep[] {
  let x = 0;
  return site.waves.map((wave) => {
    const width = even ? 100 / site.waves.length : (wave.ehp / scale.ehp) * 100;
    const step = { wave, x, width, height: (wave.dps / scale.dps) * 100, extra: (wave.optionalDps / scale.dps) * 100 };
    x += width;
    return step;
  });
}

/**
 * A site drawn like an elevation chart: each step is a wave, as tall as its
 * incoming DPS and as wide as the hit points to chew through. The peak wave is
 * lit, and a faint cap shows what waking the optional ships would add. `even`
 * gives every wave the same width, for a card too small to read lengths.
 */
export function RunProfile({ site, scale, even = false, className }: { site: SiteBrief; scale: ProfileScale; even?: boolean; className?: string }) {
  const label = site.waves.map((wave) => `${wave.label} ${formatQuantity(wave.dps)} DPS, ${shortEhp(wave.ehp)} EHP`).join('; ');
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`${site.name}: ${label}`} className={cn('block w-full overflow-visible', className)}>
      <line x1={0} x2={100} y1={100} y2={100} vectorEffect="non-scaling-stroke" className="stroke-border-active" />
      {profileSteps(site, scale, even).map(({ wave, x, width, height, extra }) => {
        const inner = Math.max(0.5, width - 0.5);
        const peak = wave === site.peak;
        return (
          <g key={wave.id}>
            {extra > 0 && <rect x={x} y={100 - height - extra} width={inner} height={extra} className="fill-tone-orange/25" />}
            <rect x={x} y={100 - height} width={inner} height={height} className={peak ? 'fill-hostile/55' : 'fill-hostile/20'} />
            <line x1={x} x2={x + inner} y1={100 - height} y2={100 - height} strokeWidth={2} vectorEffect="non-scaling-stroke" className={peak ? 'stroke-hostile' : 'stroke-hostile/60'} />
          </g>
        );
      })}
    </svg>
  );
}

/** A label over a figure, set tight for headers and card rows. */
export function Figure({ label, note, tone = 'text-name', children }: { label: string; note?: string; tone?: string; children: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className={eyebrow({ size: 'micro' })}>{label}</span>
      <span className={cn('whitespace-nowrap font-data text-lead font-semibold leading-tight tabular-nums', tone)}>{children}</span>
      {note && <span className="font-data text-micro text-muted">{note}</span>}
    </span>
  );
}

function ShipName({ ship }: { ship: ShipBrief }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="font-data text-ui font-semibold tabular-nums text-name">{ship.quantity}×</span>
        <span className="truncate text-nav text-name">{ship.name}</span>
      </span>
      <span className="flex flex-wrap items-center gap-1 empty:hidden">
        {ship.optional && <Pill>Optional</Pill>}
        {ship.trigger && <Pill tone={TRIGGER_TONE}>{ship.trigger}</Pill>}
        {ship.effects.map((key) => (
          <Pill key={key} tone={EWAR_TONE[key]}>
            {key === 'neut' ? `${EWAR_LABEL[key]} ${ship.drain}` : EWAR_LABEL[key]}
          </Pill>
        ))}
      </span>
    </span>
  );
}

const SHIP_COLUMNS = 'grid-cols-[2.5rem_minmax(0,1fr)_4.5rem] md:grid-cols-[2.5rem_minmax(0,1fr)_repeat(6,3.6rem)]';
const DEEP_CELL = 'hidden text-right font-data text-ui tabular-nums text-text md:block';

function ShipHead() {
  return (
    <div className={cn('grid items-center gap-x-3 px-4 pt-2.5', SHIP_COLUMNS, eyebrow({ size: 'micro' }))}>
      <span className="col-span-2">Ship</span>
      <span className="text-right">DPS each</span>
      {['Alpha', 'EHP', 'Orbit', 'Speed', 'Sig'].map((label) => (
        <span key={label} className="hidden text-right md:block">{label}</span>
      ))}
    </div>
  );
}

function ShipRow({ ship }: { ship: ShipBrief }) {
  return (
    <li className={cn('grid items-center gap-x-3 border-b border-border-soft px-4 py-2 last:border-b-0', SHIP_COLUMNS, ship.optional && 'opacity-60')}>
      <TypeIcon typeId={ship.typeId} size={40} alt="" mono={ship.name} className="rounded-ctl" />
      <ShipName ship={ship} />
      <span className="text-right font-data text-ui font-semibold tabular-nums text-name">{formatQuantity(ship.dps)}</span>
      <span className={DEEP_CELL}>{formatQuantity(ship.alpha)}</span>
      <span className={DEEP_CELL}>{shortEhp(ship.ehp)}</span>
      <span className={DEEP_CELL}>{shortRange(ship.orbit)}</span>
      <span className={DEEP_CELL}>{ship.speed === 0 ? '—' : `${formatQuantity(ship.speed)}`}</span>
      <span className={DEEP_CELL}>{formatQuantity(ship.sig)}</span>
    </li>
  );
}

function WaveHead({ wave }: { wave: WaveBrief }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border-soft bg-row-hover px-4 py-2.5">
      <span className="flex items-baseline gap-3">
        <span className="font-display text-h3 font-bold text-name">{wave.label}</span>
        <span className="font-data text-ui tabular-nums text-text">{formatQuantity(wave.dps)} DPS</span>
        <span className="font-data text-ui tabular-nums text-muted">{shortEhp(wave.ehp)} EHP</span>
        {wave.optionalDps > 0 && <span className="font-data text-ui tabular-nums text-tone-orange">+{formatQuantity(wave.optionalDps)} optional</span>}
      </span>
      <TackleChips tackle={wave.tackle} empty="No tackle" />
    </div>
  );
}

export function triggerText(ship: ShipBrief): string {
  return ship.trigger === 'Trigger' ? ship.name : `${ship.name} (${ship.trigger})`;
}

/** One line per wave: what it does to you, and the ship that brings the next one. */
export function WaveList({ waves }: { waves: readonly WaveBrief[] }) {
  return (
    <ul className="px-4 py-2">
      {waves.map((wave) => (
        <li key={wave.id} className="flex flex-col gap-1.5 border-b border-border-soft py-2.5 last:border-b-0">
          <span className="flex items-baseline gap-3">
            <span className="w-20 text-nav font-semibold text-name">{wave.label}</span>
            <span className="font-data text-ui tabular-nums text-text">{formatQuantity(wave.dps)} DPS</span>
            <span className="font-data text-ui tabular-nums text-muted">{shortEhp(wave.ehp)} EHP</span>
          </span>
          <TackleChips tackle={wave.tackle} empty="No tackle" />
          {wave.trigger && <span className="text-ui text-tone-orange">▼ {triggerText(wave.trigger)}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Every wave in order, joined by what starts the next one. */
export function WaveSequence({ waves }: { waves: readonly WaveBrief[] }) {
  return (
    <ol className="flex flex-col">
      {waves.map((wave, index) => (
        <li key={wave.id}>
          <Card className="overflow-hidden">
            <WaveHead wave={wave} />
            <ShipHead />
            <ul>
              {wave.ships.map((ship) => (
                <ShipRow key={ship.id} ship={ship} />
              ))}
            </ul>
          </Card>
          {index < waves.length - 1 && (
            <div className="ml-8 flex items-center gap-3 border-l border-dashed border-tone-orange/50 py-3 pl-4 text-ui text-muted">
              <span className="text-tone-orange" aria-hidden>▼</span>
              {wave.trigger ? <span>{waves[index + 1]!.label} starts from <span className="text-name">{triggerText(wave.trigger)}</span></span> : <span>No trigger recorded</span>}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

/** What there is to harvest, each row filled by its share of the total. */
export function ResourceTable({ site }: { site: SiteBrief }) {
  const total = Math.max(1, site.value);
  return (
    <ul>
      {site.resources.map((resource) => (
        <li key={resource.id} className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-border-soft px-4 py-2.5 last:border-b-0">
          <TypeIcon typeId={resource.typeId ?? 0} size={40} alt="" mono={resource.resourceName} />
          <span className="flex min-w-0 flex-col gap-1.5">
            <span className="flex items-baseline justify-between gap-3">
              <span className="truncate text-nav text-name">{resource.resourceName}</span>
              <span className={dataLabel({ size: 'micro' })}>
                {formatQuantity(resource.units)} units · {formatQuantity(resource.volumeM3)} m³
              </span>
            </span>
            <ProgressBar pct={((resource.effectiveIsk ?? 0) / total) * 100} tone="green" />
          </span>
          <span className="w-16 text-right font-data text-ui font-semibold tabular-nums text-isk">{formatIskShort(resource.effectiveIsk)}</span>
        </li>
      ))}
    </ul>
  );
}

/** A tile shaded by how it scores on the chosen measure, from 0 to 1. */
export function useHeat<E extends HTMLElement>(share: number) {
  return useStyleProperty<E>('--heat', `${Math.round(4 + share * 46)}%`);
}
