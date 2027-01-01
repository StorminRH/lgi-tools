import { EveImage } from '@/components/eve-image';
import { Pill } from '@/components/ui/pill';
import { drainLabel, effectSources, type EwarKey } from '../ewar';
import type { Npc, Wave } from '../types';
import { EWAR_LABEL, EWAR_TONE } from './wormhole-styles';

export function EffectBadge({ effect, rate }: {
  effect: EwarKey;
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
      {EWAR_LABEL[effect]}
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
      {effects.length === 0 && missing && 'EWAR unknown'}
      {effects.map(({ key, sources }) => (
        <EffectBadge
          key={key}
          effect={key}
          rate={key === 'neut' ? drainLabel(sources, individual, peakWaves) : null}
        />
      ))}
    </span>
  );
}
