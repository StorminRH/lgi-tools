import { Collapsible, CollapsibleChevron, CollapsibleFold } from '@/components/ui/collapsible';
import { ChevronDownIcon } from '@/components/ui/icons';
import { formatQuantity } from '@/lib/format/number';
import type { Npc, Wave } from '../types';
import { optionalNpc, wavePressure } from '../wave-damage';
import { EwarRow } from './EwarRow';
import { NpcRow } from './NpcRow';
import { SiteShipClasses } from './SiteShipClasses';

function cueName(npc: Npc): string {
  if (optionalNpc(npc)) return npc.sleeperName + ' (optional)';
  if (npc.triggerLabel?.includes('Attack')) return npc.sleeperName + ' (on attack)';
  if (npc.triggerLabel === '1st Death Trigger') return npc.sleeperName + ' (first kill)';
  return npc.sleeperName;
}

function Cue({ label, tone, children, timer }: {
  label: string;
  tone: string;
  children: string;
  timer?: boolean;
}) {
  return (
    <span className="flex gap-1" data-wave-timer={timer || undefined}>
      <span className={'w-[50px] shrink-0 ' + tone}>{label}</span>
      {children}
    </span>
  );
}

const CUES = 'text-bar font-medium text-name';

function waveCues(npcs: Npc[], final: boolean, defenders: boolean, timer?: string) {
  const triggers = npcs.filter((npc) => npc.triggerLabel?.includes('Trigger'));
  const scrams = npcs.filter((npc) => npc.scram);
  const names = (ships: Npc[]) => [...new Set(ships.map(cueName))].join(', ');
  if (!timer && !triggers.length && !scrams.length && defenders) return null;
  const kills = (
    <>
      {!triggers.length && final && !defenders && <span className="text-muted">Final wave</span>}
      {(triggers.length > 0 || (!final && !defenders)) && (
        <Cue label="Trigger:" tone="text-tone-orange">{names(triggers) || 'Unconfirmed'}</Cue>
      )}
      {scrams.length > 0 && <Cue label="Scram:" tone="text-tone-red-soft">{names(scrams)}</Cue>}
    </>
  );
  // An open wave lists its ships, so only the timer, which no ship row shows, stays in the header.
  if (!timer) {
    return <CollapsibleFold data-wave-cues className={CUES}><span className="grid gap-0.5 pt-1.5">{kills}</span></CollapsibleFold>;
  }
  return (
    <span data-wave-cues className={CUES}>
      <span className="block pt-1.5"><Cue timer label="Trigger:" tone="text-tone-orange">{timer}</Cue></span>
      <CollapsibleFold><span className="grid gap-0.5 pt-0.5">{kills}</span></CollapsibleFold>
    </span>
  );
}

export function WaveCard({
  wave,
  open = false,
  onOpenChange,
  final = false,
  defenders = false,
  guide = false,
  peak = false,
  timer,
}: {
  wave: Wave;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  final?: boolean;
  defenders?: boolean;
  guide?: boolean;
  peak?: boolean;
  /** When the wave arrives, for one that comes on a timer instead of a kill. */
  timer?: string;
}) {
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      slide
      className="encounter-wave border-t border-b-0 border-border"
      headerClassName="grid gap-x-2.5 gap-y-0 px-4 py-2.5 text-left"
      header={
        <>
          {defenders ? (
            <span data-defenders className="text-ui font-semibold text-name">Defenders</span>
          ) : (
            <span data-wave-number className="rounded-md border border-border px-1 py-0.5 font-data text-small">
              <span className="sr-only">{wave.waveLabel}</span>
              <span aria-hidden>{guide && 'Wave '}{String(wave.waveNumber).padStart(2, '0')}</span>
            </span>
          )}
          <EwarRow npcs={wave.npcs} />
          <span className={peak && !defenders ? 'text-tone-orange' : 'text-text'} data-pressure>
            {wavePressure(wave)}
          </span>
          <CollapsibleChevron><ChevronDownIcon size={15} /></CollapsibleChevron>
          {waveCues(wave.npcs, final, defenders, timer)}
        </>
      }
    >
      <div className="bg-bg-deep/50 px-3.5 py-0.5">
        {wave.npcs.map((npc) => <NpcRow key={npc.id} npc={npc} guide={guide} />)}
      </div>
      {guide && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-soft px-3.5 py-2 text-caption text-muted">
          <span><SiteShipClasses site={{ waves: [wave] }} labels /></span>
          <span>Alpha {formatQuantity(wave.alphaTotal)} · {formatQuantity(wave.ehpTotal)} EHP</span>
        </div>
      )}
    </Collapsible>
  );
}
