import type { ReactNode } from 'react';
import { EveImage } from '@/components/eve-image';
import { cn } from '@/components/ui/cn';
import type { WormholeEffect } from '@/data/eve-data/wormhole-contract';

export type IntelIconKind = 'harvestables' | 'hacking' | 'combat' | 'pilot' | 'market' | 'wormhole' | 'expand';

/** The brackets the EVE client draws on sites in space. */
const SITE_BRACKET = {
  harvestables: 'mask-[url(/icons/ccp/site-ore.png)]',
  hacking: 'mask-[url(/icons/ccp/site-relic.png)]',
  combat: 'mask-[url(/icons/ccp/site-combat.png)]',
} as const;

type SiteIconKind = keyof typeof SITE_BRACKET;

function isSiteIcon(kind: IntelIconKind): kind is SiteIconKind {
  return kind in SITE_BRACKET;
}

const PATHS: Record<Exclude<IntelIconKind, SiteIconKind | 'wormhole'>, string> = {
  pilot: 'M8 1.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM2 15v-2a6 5 0 0 1 12 0v2Z',
  market: 'M2 2h1v11h12v1H2Zm3 6h2v3H5Zm4-3h2v6H9Zm4-4h2v10h-2Z',
  expand: 'm5 2 6 6-6 6Z',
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
  if (kind === 'wormhole') {
    return <EveImage source="static" src="/icons/ccp/wormhole.png" width={16} height={16} alt="" aria-hidden="true" className={cn('size-icon-sm shrink-0', className)} />;
  }
  if (isSiteIcon(kind)) {
    // The brackets are 16px art, so they draw at that size to stay sharp.
    return (
      <span
        aria-hidden="true"
        className={cn('inline-block size-4 shrink-0 bg-current mask-contain mask-center mask-no-repeat', SITE_BRACKET[kind], TONE[kind], className)}
      />
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={cn('size-icon-sm shrink-0', TONE[kind], className)}>
      <path d={PATHS[kind]} fillRule="evenodd" />
    </svg>
  );
}

const EFFECT_GLYPH: Record<WormholeEffect, ReactNode> = {
  pulsar: (
    <>
      <circle cx="12" cy="12" r="2.6" fill="currentColor" />
      <circle cx="12" cy="12" r="6.2" opacity={0.45} />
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
      <path d="M10.4 10.2C3.5 3.5 3.5 20.5 10.4 13.8M13.6 10.2C20.5 3.5 20.5 20.5 13.6 13.8M12 2.5v4M12 17.5v4" />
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
      <circle cx="8.5" cy="13" r="4.3" fill="currentColor" fillOpacity={0.35} />
      <circle cx="8.5" cy="13" r="4.3" />
      <circle cx="18" cy="9.5" r="2.1" fill="currentColor" />
      <path d="M12.6 11.4q2.6-1.6 3.6-1.6" />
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
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('size-icon-sm shrink-0', EFFECT_TONE[effect], className)}
    >
      {EFFECT_GLYPH[effect]}
    </svg>
  );
}
