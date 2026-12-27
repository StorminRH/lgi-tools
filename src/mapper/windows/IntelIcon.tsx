import type { ReactNode } from 'react';
import { cn } from '@/components/ui/cn';
import type { WormholeEffect } from '@/data/eve-data/wormhole-contract';

export type IntelIconKind = 'harvestables' | 'hacking' | 'combat' | 'pilot' | 'market' | 'wormhole' | 'expand';

// Keep about 14px of visible ink in a 16px box, including at the edge of a map node.
// The site and wormhole silhouettes follow the EVE brackets in public/icons/ccp.
const ICON_SIZE = 'size-[16px] shrink-0';

const GLYPH: Record<IntelIconKind, ReactNode> = {
  harvestables: (
    <path d="M5.5 2h5L13 5l-2.5 3h-5L3 5ZM2.5 9H6l1.5 2.5L6 14H2.5L1 11.5Zm7.5 0h3.5l1.5 2.5-1.5 2.5H10l-1.5-2.5Z" />
  ),
  hacking: (
    <>
      <circle cx="8" cy="6.5" r="3.25" fillOpacity={0.5} stroke="currentColor" strokeWidth={1.5} />
      <path d="M1 5h2v1.5a5 5 0 0 0 10 0V5h2v1.5a7 7 0 0 1-14 0Z" />
    </>
  ),
  combat: <path d="M8 1.5 12.5 6h-9ZM1 7h5.5L8 9l1.5-2H15l-7 8Z" />,
  wormhole: (
    <path d="M9.5.5Q7.8 2.6 9 5q3.3-2 6 .8-2.7-.6-4 1.4 3.4 1.8 2.3 5.6Q12.4 10 10 10q.2 3.8-3.5 5.5Q8.2 13.4 7 11q-3.3 2-6-.8 2.7.6 4-1.4Q1.6 7 2.7 3.2 3.6 6 6 6 5.8 2.2 9.5.5Z" />
  ),
  pilot: <path d="M8 1.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM2 15v-2a6 5 0 0 1 12 0v2Z" />,
  market: <path d="M2 2h1v11h12v1H2Zm3 6h2v3H5Zm4-3h2v6H9Zm4-4h2v10h-2Z" />,
  expand: <path d="m5 2 6 6-6 6Z" />,
};

const TONE: Record<IntelIconKind, string> = {
  harvestables: 'text-intel-harvest',
  hacking: 'text-intel-hack',
  combat: 'text-intel-combat',
  pilot: 'text-intel-pilot',
  market: 'text-intel-market',
  wormhole: 'text-intel-wormhole',
  expand: 'text-muted',
};

export function IntelIcon({ kind, className }: { readonly kind: IntelIconKind; readonly className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={cn(ICON_SIZE, TONE[kind], className)}>
      {GLYPH[kind]}
    </svg>
  );
}

const EFFECT_GLYPH: Record<WormholeEffect, ReactNode> = {
  pulsar: (
    <>
      <circle cx="12" cy="12" r="2.6" fill="currentColor" />
      <circle cx="12" cy="12" r="7" opacity={0.7} />
      <path d="M14.3 9.7 21 3M9.7 14.3 3 21" strokeWidth={2.3} />
    </>
  ),
  'black-hole': (
    <>
      <circle cx="12" cy="12" r="4.8" className="fill-bg-deep" />
      <ellipse cx="12" cy="12" rx="10.5" ry="3.4" transform="rotate(-18 12 12)" />
      <path d="M7.4 9.6a4.8 4.8 0 0 1 9.2 0" />
    </>
  ),
  magnetar: (
    <>
      <circle cx="12" cy="12" r="2.3" fill="currentColor" />
      <path d="M10 10C0 0 0 24 10 14M14 10C24 0 24 24 14 14M12 2v4M12 18v4" />
    </>
  ),
  'red-giant': (
    <>
      <circle cx="12" cy="12" r="6.4" fill="currentColor" fillOpacity={0.35} />
      <circle cx="12" cy="12" r="6.4" />
      <circle cx="12" cy="12" r="10" strokeDasharray="2 2.7" opacity={0.7} />
    </>
  ),
  'cataclysmic-variable': (
    <>
      <circle cx="8" cy="13.5" r="5.5" fill="currentColor" fillOpacity={0.35} />
      <circle cx="8" cy="13.5" r="5.5" />
      <circle cx="19" cy="8" r="2.5" fill="currentColor" />
      <path d="M13 11q1.5-1.5 4-2" />
    </>
  ),
  'wolf-rayet': (
    <>
      <path
        d="M12 1.5 13.3 8.86 19.42 4.58 15.14 10.7 22.5 12 15.14 13.3 19.42 19.42 13.3 15.14 12 22.5 10.7 15.14 4.58 19.42 8.86 13.3 1.5 12 8.86 10.7 4.58 4.58 10.7 8.86Z"
        fill="currentColor"
        fillOpacity={0.3}
      />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" />
    </>
  ),
};

const EFFECT_TONE: Record<WormholeEffect, string> = {
  pulsar: 'text-effect-pulsar',
  'black-hole': 'text-effect-black-hole',
  magnetar: 'text-effect-magnetar',
  'red-giant': 'text-effect-red-giant',
  'cataclysmic-variable': 'text-effect-cataclysmic-variable',
  'wolf-rayet': 'text-effect-wolf-rayet',
};

export function WormholeEffectIcon({ effect, className }: { readonly effect: WormholeEffect; readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn(ICON_SIZE, EFFECT_TONE[effect], className)}
    >
      {EFFECT_GLYPH[effect]}
    </svg>
  );
}
