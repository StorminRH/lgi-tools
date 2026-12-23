import type { PillTone } from '@/components/ui/tones';
import {
  SITE_TYPE_LABEL,
  siteClassPill,
} from '@/features/wormhole-sites/components/wormhole-styles';
import { activeEwarKeys, npcEwar, type EwarKey } from '@/features/wormhole-sites/ewar';
import { displayableResources } from '@/features/wormhole-sites/resource-display';
import { isWaveDrivenSiteType, primarySiteIsk } from '@/features/wormhole-sites/site-type';
import { WORMHOLE_CLASSES } from '@/features/wormhole-sites/site-taxonomy';
import type { Npc, SiteDetail, SiteResource, SiteType, Wave } from '@/features/wormhole-sites/types';
import { formatQuantity } from '@/lib/format/number';

// The mockups' view of a site: every figure on screen is worked out here from
// the catalogue, so all four layouts agree on what a site is worth and how
// hard it hits. Optional ships are kept out of the totals and shown apart.

/** Ships that field each effect in one wave, and the wave's total drain. */
export interface Tackle {
  scram: number;
  web: number;
  neut: number;
  rr: number;
  drain: number;
}

export interface ShipBrief {
  id: number;
  typeId: number;
  name: string;
  code: string;
  quantity: number;
  optional: boolean;
  trigger: string | null;
  effects: EwarKey[];
  drain: number;
  dps: number;
  alpha: number;
  ehp: number;
  orbit: number;
  speed: number;
  sig: number;
}

export interface WaveBrief {
  id: number;
  label: string;
  dps: number;
  optionalDps: number;
  alpha: number;
  ehp: number;
  tackle: Tackle;
  ships: ShipBrief[];
  trigger: ShipBrief | null;
}

export interface SiteImage {
  typeId: number;
  /** A Sleeper hull fills its frame; a gas or ore icon sits inside it. */
  hull: boolean;
}

export interface SiteBrief {
  id: number;
  name: string;
  type: SiteType;
  /** The tab a site is filed under: its class, or its resource type. */
  group: SiteGroup;
  waveDriven: boolean;
  classPill: { tone: PillTone; label: string } | null;
  signature: string;
  image: SiteImage | null;
  value: number;
  iskPerEhp: number;
  peak: WaveBrief | null;
  ehp: number;
  /** The most of each effect any single wave fields. */
  tackle: Tackle;
  waves: WaveBrief[];
  resources: SiteResource[];
}

export const SITE_GROUPS = [...WORMHOLE_CLASSES, 'Gas', 'Ore'] as const;
export type SiteGroup = (typeof SITE_GROUPS)[number];



// The site contract drops each ship's type id, so the mockups look the render
// up by name. A real build would carry `typeId` through mergeNpc instead.
const RANK_ORDER = ['Patroller', 'Watchman', 'Escort', 'Outguard', 'Defender', 'Upholder', 'Preserver', 'Safeguard', 'Sentinel', 'Keeper', 'Warden', 'Guardian'];
const HULL_RANKS: Record<string, { first: number; ranks: readonly string[] }> = {
  Sleepless: { first: 30188, ranks: RANK_ORDER },
  Awakened: { first: 30200, ranks: ['Patroller', 'Watchman', 'Escort', 'Defender', 'Upholder', 'Preserver', 'Sentinel', 'Keeper', 'Warden'] },
  Emergent: { first: 30209, ranks: ['Patroller', 'Watchman', 'Escort', 'Defender', 'Upholder', 'Preserver', 'Sentinel', 'Keeper', 'Warden'] },
};
const SENTRY_TYPE_ID = 30460;

export function sleeperTypeId(name: string): number {
  const [hull = '', rank = ''] = name.split(' ');
  const family = HULL_RANKS[hull];
  const index = family?.ranks.indexOf(rank) ?? -1;
  return family && index >= 0 ? family.first + index : SENTRY_TYPE_ID;
}

const NO_TACKLE: Tackle = { scram: 0, web: 0, neut: 0, rr: 0, drain: 0 };

function shipBrief(npc: Npc): ShipBrief {
  const optional = npc.triggerLabel?.startsWith('Opt') ?? false;
  return {
    id: npc.id,
    typeId: sleeperTypeId(npc.sleeperName),
    name: npc.sleeperName,
    code: npc.sleeperClassCode,
    quantity: npc.quantity,
    optional,
    trigger: optional ? null : npc.triggerLabel,
    effects: activeEwarKeys(npcEwar(npc)),
    drain: Math.abs(npc.neut ?? 0),
    dps: npc.dps ?? 0,
    alpha: npc.alpha ?? 0,
    ehp: npc.ehp ?? 0,
    orbit: npc.distance ?? 0,
    speed: npc.speed ?? 0,
    sig: npc.sig ?? 0,
  };
}

function waveTackle(ships: readonly ShipBrief[]): Tackle {
  const total = { ...NO_TACKLE };
  for (const ship of ships) {
    for (const effect of ship.effects) total[effect] += ship.quantity;
    total.drain += ship.drain * ship.quantity;
  }
  return total;
}

function sumShips(ships: readonly ShipBrief[], read: (ship: ShipBrief) => number): number {
  return ships.reduce((sum, ship) => sum + read(ship) * ship.quantity, 0);
}

function waveBrief(wave: Wave): WaveBrief {
  const ships = wave.npcs.map(shipBrief);
  const extra = ships.filter((ship) => ship.optional);
  const optionalDps = sumShips(extra, (ship) => ship.dps);
  return {
    id: wave.id,
    label: wave.waveLabel,
    dps: wave.dpsTotal - optionalDps,
    optionalDps,
    alpha: wave.alphaTotal - sumShips(extra, (ship) => ship.alpha),
    ehp: wave.ehpTotal - sumShips(extra, (ship) => ship.ehp),
    tackle: waveTackle(ships.filter((ship) => !ship.optional)),
    ships,
    trigger: ships.find((ship) => ship.trigger?.includes('Trigger')) ?? null,
  };
}

function peakTackle(waves: readonly WaveBrief[]): Tackle {
  const most = { ...NO_TACKLE };
  for (const { tackle } of waves) {
    for (const key of Object.keys(most) as (keyof Tackle)[]) most[key] = Math.max(most[key], tackle[key]);
  }
  return most;
}

/** A combat site wears its toughest ship; a gas or ore site its richest resource. */
function siteImage(waveDriven: boolean, waves: readonly WaveBrief[], resources: readonly SiteResource[]): SiteImage | null {
  if (waveDriven) {
    const toughest = waves.flatMap((wave) => wave.ships).sort((a, b) => b.ehp - a.ehp || b.dps - a.dps)[0];
    return toughest ? { typeId: toughest.typeId, hull: true } : null;
  }
  const richest = [...resources].sort((a, b) => (b.effectiveIsk ?? 0) - (a.effectiveIsk ?? 0))[0];
  return richest?.typeId ? { typeId: richest.typeId, hull: false } : null;
}

function siteGroup(site: SiteDetail): SiteGroup {
  if (site.siteType === 'gas') return 'Gas';
  return site.wormholeClass ?? 'Ore';
}

export function siteBrief(site: SiteDetail): SiteBrief {
  const waves = site.waves.map(waveBrief);
  const resources = displayableResources(site.resources);
  const waveDriven = isWaveDrivenSiteType(site.siteType);
  return {
    id: site.id,
    name: site.name,
    type: site.siteType,
    group: siteGroup(site),
    waveDriven,
    classPill: siteClassPill(site),
    signature: site.signatureLabel,
    image: siteImage(waveDriven, waves, resources),
    value: primarySiteIsk(site) ?? 0,
    iskPerEhp: site.iskPerEhp ?? 0,
    peak: waves.reduce<WaveBrief | null>((top, wave) => (top && top.dps >= wave.dps ? top : wave), null),
    ehp: waves.reduce((sum, wave) => sum + wave.ehp, 0),
    tackle: peakTackle(waves),
    waves,
    resources,
  };
}

export function siteSubtitle(site: SiteBrief): string {
  return `${SITE_TYPE_LABEL[site.type]} ${site.signature.includes('Anomaly') ? 'anomaly' : 'signature'}`;
}

export function shortEhp(ehp: number): string {
  return ehp >= 1_000_000 ? `${(ehp / 1_000_000).toFixed(2)}M` : `${formatQuantity(ehp / 1000)}k`;
}

export function shortRange(metres: number): string {
  return metres === 0 ? '—' : `${formatQuantity(metres / 1000)} km`;
}

const ORDINAL_SUFFIX: Record<number, string> = { 1: 'st', 2: 'nd', 3: 'rd' };

function ordinal(position: number): string {
  const suffix = position > 10 && position < 14 ? 'th' : (ORDINAL_SUFFIX[position % 10] ?? 'th');
  return `${position}${suffix}`;
}

/** Where a site stands among the sites in its group, such as `2nd of 8 in C5`. */
export function groupRank(site: SiteBrief, sites: readonly SiteBrief[], read: (site: SiteBrief) => number): string {
  const peers = sites.filter((peer) => peer.group === site.group);
  const ahead = peers.filter((peer) => read(peer) > read(site)).length;
  return `${ordinal(ahead + 1)} of ${peers.length} in ${site.group}`;
}

const TACKLE_VERB = { scram: 'warp scramble', web: 'web', neut: 'drain capacitor', rr: 'repair each other' } as const;

function joinWords(words: readonly string[]): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)!}`;
}

function tackleSentence(site: SiteBrief): string | null {
  const threats = (['scram', 'web', 'neut', 'rr'] as const).flatMap((key) => {
    const count = site.tackle[key];
    return count === 0 ? [] : [`${count} that ${TACKLE_VERB[key]}`];
  });
  return threats.length === 0 ? 'No scrams, webs or neuts recorded.' : `Most ships in any one wave: ${joinWords(threats)}.`;
}

/** The at-a-glance summary, written from the numbers rather than by hand. */
export function briefingLines(site: SiteBrief): string[] {
  const { peak, waves } = site;
  if (peak === null) return ['No Sleeper presence is recorded for this site.'];
  const position = waves.length === 1 ? 'The defenders deal' : `${peak.label} hits hardest at`;
  const optional = waves.find((wave) => wave.optionalDps > 0);
  return [
    `${position} ${formatQuantity(peak.dps)} DPS, with a ${formatQuantity(peak.alpha)} alpha.`,
    tackleSentence(site),
    optional ? `${optional.label} rises to ${formatQuantity(optional.dps + optional.optionalDps)} DPS if you wake the optional ships.` : null,
  ].filter((line) => line !== null);
}

/** Two sites worth looking at next: same group, same type first. */
export function relatedBriefs(site: SiteBrief, sites: readonly SiteBrief[]): SiteBrief[] {
  return sites
    .filter((peer) => peer.group === site.group && peer.id !== site.id)
    .sort((a, b) => Number(b.type === site.type) - Number(a.type === site.type))
    .slice(0, 3);
}
