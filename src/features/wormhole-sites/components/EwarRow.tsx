import { EveImage } from '@/components/eve-image';
import { InfoIcon } from '@/components/ui/icons';
import { Pill } from '@/components/ui/pill';
import { Popover } from '@/components/ui/popover';
import { drainLabel, effectSources, EWAR_ORDER, type EwarKey } from '../ewar';
import { SLEEPER_CLASS_CODES, SLEEPER_CLASS_LABEL } from '../sleeper-classes';
import type { Npc, Wave } from '../types';
import { optionalNpc } from '../wave-damage';
import { ShipClassIcon } from './ShipClassIcon';
import { EWAR_LABEL, EWAR_TONE } from './wormhole-styles';

const EFFECT_NAMES: Record<EwarKey, string> = {
  scram: 'Warp scrambler',
  web: 'Stasis webifier',
  neut: 'Energy neutralizer',
  rr: 'Remote repair',
};

function EffectBadge({ effect, extra, rate }: {
  effect: EwarKey;
  extra?: boolean;
  rate?: string | null;
}) {
  return (
    <Pill tone={EWAR_TONE[effect]} className="gap-1 rounded-md py-0 pr-1.5 pl-0.5 text-micro whitespace-nowrap">
      <EveImage
        source="static"
        src={`/icons/ccp/ewar-${effect}.png`}
        alt=""
        width={22}
        height={22}
      />
      {EWAR_LABEL[effect]}{extra && '*'}
      {rate && <span className="font-medium">{rate}</span>}
    </Pill>
  );
}

export function EwarRow({ npcs, peakWaves, individual = false }: {
  npcs: Npc[];
  peakWaves?: Wave[];
  individual?: boolean;
}) {
  const effects = effectSources(npcs);
  const missing = npcs.some((npc) => npc.web == null && npc.scram == null && npc.dps == null);
  return (
    <span className="flex flex-wrap items-center gap-1 text-small text-muted" data-effects>
      {effects.length === 0 && (missing ? 'EWAR unknown' : 'No EWAR')}
      {effects.map(({ key, sources }) => (
        <EffectBadge
          key={key}
          effect={key}
          extra={!individual && sources.every(optionalNpc)}
          rate={key === 'neut' ? drainLabel(sources, individual, peakWaves) : null}
        />
      ))}
    </span>
  );
}

export function IconKey() {
  return (
    <Popover
      label="Icon key"
      trigger={<><InfoIcon size={15} /> Icon key</>}
      triggerClassName="inline-flex items-center gap-1 whitespace-nowrap text-small text-text hover:text-name"
      align="end"
      openOnHover={false}
    >
      <div className="grid grid-cols-[auto_1fr] items-center justify-items-start gap-2">
        {EWAR_ORDER.map((effect) => (
          <div className="contents" key={effect}>
            <EffectBadge effect={effect} />
            {EFFECT_NAMES[effect]}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {SLEEPER_CLASS_CODES.map((code) => (
          <span className="flex items-center gap-1" key={code}>
            <ShipClassIcon code={code} decorative />
            {SLEEPER_CLASS_LABEL[code]}
          </span>
        ))}
      </div>
      <p className="text-small">
        * Only optional ships apply this effect. Ranges include optional groups.
        Neut shows potential capacitor drain in range. Peak is the highest drain in one wave.
      </p>
    </Popover>
  );
}
