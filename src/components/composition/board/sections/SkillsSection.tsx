import { useMemo } from 'react';
import { entryTimes } from '@/features/skill-queue/progress';
import { Collapsible } from '@/components/ui/collapsible';
import { cn } from '@/components/ui/cn';
import { Dot } from '@/components/ui/dot';
import { SectionPanel } from '@/components/ui/section-panel';
import type { BoardSection, BoardSkillsData } from '@/composition/board/api-contract';
import type { SkillCatalogGroup } from '@/data/eve-data/api-contract';
import { formatQuantity } from '@/lib/format/number';
import { effectiveSkills, groupSkills, type SkillGroupModel } from '../board-view-model';
import { SectionBody, SectionNote } from '../SectionBody';

const PIPS = [1, 2, 3, 4, 5] as const;

export function SkillsSection({
  section,
  catalog,
  now,
  className,
}: {
  section: BoardSection<BoardSkillsData>;
  catalog: readonly SkillCatalogGroup[] | null;
  now: number;
  className?: string;
}) {
  const skills = section.state === 'ready' ? section.data : null;
  // Grouping only changes when a queue entry finishes or ESI sends a new sheet.
  const lastFinish = skills?.queue.reduce((last, entry) => {
    const { finish } = entryTimes(entry);
    return finish !== null && finish <= now ? Math.max(last, finish) : last;
  }, -Infinity) ?? -Infinity;
  const effective = useMemo(() => skills && effectiveSkills(skills, lastFinish), [skills, lastFinish]);
  const groups = useMemo(() => effective && catalog ? groupSkills(effective, catalog) : [], [effective, catalog]);
  return (
    <SectionPanel
      title="Skills"
      meta={
        effective === null
          ? undefined
          : `${formatQuantity(effective.known)} known · ${formatQuantity(effective.atV)} at V`
      }
      className={className}
    >
      <SectionBody section={section}>
        {() => catalog === null ? <SectionNote>Loading skills…</SectionNote> : (
          <div className="grid md:grid-cols-2 md:gap-x-px">
            {groups.map((group) => (
              <SkillGroup key={group.groupId} group={group} />
            ))}
          </div>
        )}
      </SectionBody>
    </SectionPanel>
  );
}

function SkillGroup({ group }: { group: SkillGroupModel }) {
  return (
    <Collapsible
      className="md:border-b"
      header={
        <span className="flex w-full items-center justify-between gap-2 text-ui">
          <span className="flex items-center gap-2 text-name">
            <span aria-hidden className="inline-block text-faint transition-transform group-open:rotate-90">
              ›
            </span>
            {group.name}
          </span>
          <span className="font-data text-micro text-muted">
            {group.trained}/{group.total}
            {group.atV > 0 && <span className="ml-2 text-evb-bright">{group.atV} at V</span>}
          </span>
        </span>
      }
    >
      <ul className="pb-1.5">
        {group.skills.map((skill) => (
          <li key={skill.typeId} className="flex items-center justify-between gap-3 px-3.5 py-[3px] pl-8 text-ui">
            <span className="truncate text-text">{skill.name}</span>
            <LevelPips level={skill.level} reported={skill.reported} />
          </li>
        ))}
      </ul>
    </Collapsible>
  );
}

// Levels a finished queue entry added, not yet in ESI's skill levels, read green.
function pipTone(pip: number, level: number, reported: number | null): 'blue' | 'green' | 'neutral' {
  if (pip > level) return 'neutral';
  return reported !== null && pip > reported ? 'green' : 'blue';
}

function LevelPips({ level, reported }: { level: number; reported: number | null }) {
  return (
    <span role="img" aria-label={`Level ${level}`} className="flex shrink-0 items-center gap-[3px]">
      {PIPS.map((pip) => (
        <Dot
          key={pip}
          tone={pipTone(pip, level, reported)}
          size="md"
          className={cn(pip > level && 'opacity-25')}
        />
      ))}
    </span>
  );
}
