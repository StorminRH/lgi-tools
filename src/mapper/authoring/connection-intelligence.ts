import {
  isTypedCodexEntry,
  remainingMassAfterTravel,
  type ConnectionMassState,
  type MassReport,
} from '@/data/eve-data/wormhole-contract';
import type {
  TypedWormholeCodexEntry,
  WormholeCodexEntry,
} from '@/data/eve-data/universe-assets';
import { lifetimeDeathWindow } from '@/data/maps/connection-hallway';
import type { ConnectionLifetime } from '@/data/maps/connection-hallway';
import {
  lifetimeDisplay,
  typedLifetimeWindow,
  type ConnectionDeathWindow,
} from '@/data/maps/connection-lifetime';
import { formatQuantity } from '@/lib/format/number';
import { formatUtcMinute } from '@/lib/format/time';
import { HOUR_MS } from '@/lib/iso-date';
import type { ConnectionDetail } from '../chain/connection-detail';

export interface CodexPanelFacts {
  readonly totalMassKg: number;
  readonly maxJumpMassKg: number;
  readonly massRegenKg: number;
  readonly lifetimeMinutes: number;
}

export type MassRowDisplay =
  | {
      readonly kind: 'range';
      readonly minKg: number;
      readonly maxKg: number;
      readonly label: string;
      readonly title: string;
    }
  | { readonly kind: 'regenerates'; readonly label: string }
  | { readonly kind: 'none' };

export type LifetimeRowDisplay =
  | { readonly kind: 'unset' }
  | {
      readonly kind: 'ceiling';
      readonly label: string;
      readonly title: string;
    }
  | {
      readonly kind: 'range';
      readonly label: string;
      readonly title: string;
    }
  | { readonly kind: 'expired'; readonly label: string };

export function isCodexSizeLocked(
  entry: WormholeCodexEntry | null,
): entry is TypedWormholeCodexEntry {
  return isTypedCodexEntry(entry);
}

export function codexPanelFacts(
  entry: WormholeCodexEntry | null,
): CodexPanelFacts | null {
  if (!isTypedCodexEntry(entry)) return null;
  return {
    totalMassKg: entry.totalMass,
    maxJumpMassKg: entry.maxJumpMass,
    massRegenKg: entry.massRegen,
    lifetimeMinutes: entry.lifetimeMinutes,
  };
}

export function formatKilograms(kg: number): string {
  const absolute = Math.abs(kg);
  if (absolute >= 1_000_000_000) {
    return `${trimNumber(kg / 1_000_000_000)}B kg`;
  }
  if (absolute >= 1_000_000) {
    return `${trimNumber(kg / 1_000_000)}M kg`;
  }
  if (absolute >= 1_000) {
    return `${trimNumber(kg / 1_000)}k kg`;
  }
  return `${Math.round(kg)} kg`;
}

export function formatDurationBound(ms: number): string {
  if (ms <= 0) return '0h';
  if (ms < HOUR_MS) {
    const minutes = Math.max(1, Math.round(ms / 60_000));
    return `${minutes}m`;
  }
  const hours = ms / HOUR_MS;
  if (hours < 10) return `${trimNumber(hours)}h`;
  return `${Math.round(hours)}h`;
}

export function massRowDisplay(
  entry: WormholeCodexEntry | null,
  massState: ConnectionMassState | null,
  observedMassKg: number | null,
  observedMassAtStateKg: number | null,
  priorMassReports?: readonly MassReport[],
  massBaselineUpperKg?: number,
): MassRowDisplay {
  if (!isTypedCodexEntry(entry)) return { kind: 'none' };
  if (entry.massRegen > 0) {
    return { kind: 'regenerates', label: 'Mass regenerates, so no estimate' };
  }
  const bounds = remainingMassAfterTravel(
    entry,
    massState,
    observedMassKg,
    observedMassAtStateKg,
    priorMassReports,
    massBaselineUpperKg,
  );
  if (bounds === null) return { kind: 'none' };
  return {
    kind: 'range',
    minKg: bounds.minKg,
    maxKg: bounds.maxKg,
    label: `${formatKilograms(bounds.minKg)}–${formatKilograms(bounds.maxKg)}`,
    title: `${formatQuantity(bounds.minKg)}–${formatQuantity(bounds.maxKg)} kg remaining`,
  };
}

type LifetimeSource =
  | { readonly kind: 'expired' }
  | {
      readonly kind: 'range';
      readonly earliestRemainingMs: number;
      readonly latestRemainingMs: number;
    }
  | { readonly kind: 'ceiling'; readonly remainingMs: number; readonly ceilingAt: number }
  | { readonly kind: 'unset' };

export type LifetimeConnection = Pick<
  ConnectionDetail,
  '_creationTime' | 'firstSeenAt'
> & {
  readonly lifetime: ConnectionLifetime;
};

function lifetimeSource(
  connection: LifetimeConnection,
  entry: WormholeCodexEntry | null,
  now: number,
): LifetimeSource {
  const window = storedDeathWindow(connection);
  if (window !== null) {
    const display = lifetimeDisplay(window, now);
    if (display.kind === 'expired') return { kind: 'expired' };
    return {
      kind: 'range',
      earliestRemainingMs: display.earliestRemainingMs,
      latestRemainingMs: display.latestRemainingMs,
    };
  }
  const typed = typedLifetimeWindow(
    connection,
    isTypedCodexEntry(entry) ? entry.lifetimeMinutes : null,
  );
  if (typed === null) return { kind: 'unset' };
  const remainingMs = Math.max(0, typed.latestAt - now);
  if (remainingMs === 0) return { kind: 'expired' };
  return { kind: 'ceiling', remainingMs, ceilingAt: typed.latestAt };
}

export function lifetimeRowDisplay(
  connection: LifetimeConnection,
  entry: WormholeCodexEntry | null,
  now: number,
): LifetimeRowDisplay {
  const source = lifetimeSource(connection, entry, now);
  if (source.kind === 'expired') return { kind: 'expired', label: 'Expired' };
  if (source.kind === 'range') {
    return {
      kind: 'range',
      label: `~${formatDurationBound(source.earliestRemainingMs)}–${formatDurationBound(source.latestRemainingMs)}`,
      title: countdownTitle(source.earliestRemainingMs, source.latestRemainingMs),
    };
  }
  if (source.kind === 'ceiling') {
    return {
      kind: 'ceiling',
      label: `≤ ${formatDurationBound(source.remainingMs)}`,
      title: `Closes by ${formatUtcMinute(source.ceilingAt)}`,
    };
  }
  return { kind: 'unset' };
}

export function lifetimeUpperBoundLabel(
  connection: LifetimeConnection,
  entry: WormholeCodexEntry | null,
  now: number,
): string | null {
  const source = lifetimeSource(connection, entry, now);
  if (source.kind === 'expired') return 'Expired';
  if (source.kind === 'range') return formatDurationBound(source.latestRemainingMs);
  if (source.kind === 'ceiling') return formatDurationBound(source.remainingMs);
  return null;
}

function storedDeathWindow(connection: {
  readonly lifetime: ConnectionLifetime;
}): ConnectionDeathWindow | null {
  return lifetimeDeathWindow(connection.lifetime);
}

function countdownTitle(earliestMs: number, latestMs: number): string {
  return `${formatDurationBound(earliestMs)}–${formatDurationBound(latestMs)} remaining`;
}

function trimNumber(value: number): string {
  return Number(value.toFixed(1)).toString();
}
