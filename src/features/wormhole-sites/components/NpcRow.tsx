import { Pill } from '@/components/ui/pill';
import { formatQuantity } from '@/lib/format/number';
import type { Npc } from '../types';
import { groupDamage, optionalNpc } from '../wave-damage';
import { EwarRow } from './EwarRow';
import { ShipClassIcon } from './ShipClassIcon';
import { TRIGGER_TONE } from './wormhole-styles';

function role(npc: Npc): string | null {
  if (!optionalNpc(npc)) return npc.triggerLabel;
  return npc.triggerLabel?.endsWith('?') ? 'Optional?' : 'Optional';
}

export function NpcRow({ npc, guide }: { npc: Npc; guide: boolean }) {
  const tag = role(npc);
  return (
    <div data-npc-group className="flex items-center gap-1.5 border-t border-border-soft py-1.5 text-small first:border-none">
      <span className="inline-flex shrink-0 items-center gap-1 text-muted">
        <ShipClassIcon code={npc.sleeperClassCode} />
        {npc.quantity}×
      </span>
      <span data-npc-name className="inline-flex flex-wrap items-center gap-1.5 font-medium text-name">
        {npc.sleeperName}
        {tag && (
          <Pill tone={TRIGGER_TONE} className="px-1.5 py-px text-micro">
            {tag}
          </Pill>
        )}
      </span>
      <EwarRow npcs={[npc]} individual />
      <span className="ml-auto inline-flex shrink-0 items-center gap-2 whitespace-nowrap font-data text-small">
        {guide && (
          <span className="text-muted">
            {npc.distance == null ? '—' : (npc.distance / 1000).toLocaleString('en-US') + ' km'}
          </span>
        )}
        <span className="min-w-[9ch] text-right text-text">{formatQuantity(groupDamage(npc))} DPS</span>
      </span>
    </div>
  );
}
