'use client';

import { type ReactNode, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/components/ui/cn';
import { Dialog, DialogHeader } from '@/components/ui/dialog';
import { Drawer } from '@/components/ui/drawer';
import { scrollArea } from '@/components/ui/scroll-area';
import { SectionPanel } from '@/components/ui/section-panel';
import { useStyleProperty } from '@/components/ui/use-style-ref';
import type { BoardSection, BoardSkillsData } from '@/composition/board/api-contract';
import { SkillQueueRows } from '@/features/skill-queue/components/SkillQueueRows';
import { formatUtcDate, formatUtcTime } from '@/lib/format/time';
import { queueHealth, queueTimeline, queueWindow, remainingQueue, type TimelineSegment } from '../board-view-model';
import { HealthLine } from '../board-bits';
import { SectionBody, SectionNote } from '../SectionBody';

/**
 * Preview the next few skills without stretching the character sheet.
 * Entries that finished since the last sync are never shown.
 */
export function QueueSection({
  section,
  names,
  now,
  pilotName,
  className,
}: {
  section: BoardSection<BoardSkillsData>;
  names: Readonly<Record<string, string>>;
  now: number;
  pilotName: string;
  className?: string;
}) {
  return (
    <SectionPanel
      title="Skill queue"
      meta={section.state === 'ready' ? <HealthLine health={queueHealth(section, now)} /> : undefined}
      className={className}
    >
      <SectionBody section={section}>
        {(skills) => <QueueBody queue={skills.queue} names={names} now={now} pilotName={pilotName} />}
      </SectionBody>
    </SectionPanel>
  );
}

function QueueBody({
  queue,
  names,
  now,
  pilotName,
}: {
  queue: BoardSkillsData['queue'];
  names: Readonly<Record<string, string>>;
  now: number;
  pilotName: string;
}) {
  const window = queueWindow(queue, now);
  if (window.total === 0) {
    return <SectionNote tone="alert">Nothing is training. Queue a skill in game.</SectionNote>;
  }
  return (
    <>
      <Timeline queue={queue} now={now} />
      <SkillQueueRows rows={window.visible} names={names} now={now} />
      {window.total > window.visible.length && (
        <FullQueue
          title={`${pilotName} · Skill queue`}
          trigger={`Show all ${window.total} skills`}
          timeline={<Timeline queue={queue} now={now} />}
        >
          <SkillQueueRows rows={remainingQueue(queue, now)} names={names} now={now} />
        </FullQueue>
      )}
    </>
  );
}

const queueTrigger =
  'w-full border-t border-border-soft px-3.5 py-2 text-left font-data text-ui text-muted transition-colors hover:bg-row-hover hover:text-isk focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-isk-sub';
const queueFrame = 'overflow-hidden rounded-card border border-border-soft';

function FullQueue({ title, trigger, timeline, children }: {
  title: string;
  trigger: string;
  timeline: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const drawerTrigger = useRef<HTMLButtonElement>(null);
  const dialogTrigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  // The viewport can cross the breakpoint while either overlay is open.
  function visibleTrigger() {
    return [dialogTrigger.current, drawerTrigger.current].find((button) => button?.getClientRects().length) ?? true;
  }
  return (
    <>
      <Drawer
        title={title}
        trigger={trigger}
        triggerRef={drawerTrigger}
        finalFocus={visibleTrigger}
        triggerClassName={cn(queueTrigger, 'md:hidden')}
        className="mx-auto max-w-3xl"
      >
        <div className={queueFrame}>
          {timeline}
          {children}
        </div>
      </Drawer>
      <Button
        variant="bare"
        ref={dialogTrigger}
        className={cn(queueTrigger, 'max-md:hidden')}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {trigger}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        labelledBy={titleId}
        finalFocus={visibleTrigger}
        className="flex max-h-[85dvh] w-[calc(100vw-2rem)] max-w-3xl flex-col"
      >
        <DialogHeader titleId={titleId} title={title} size="h3" closeLabel="Close skill queue" />
        <div className={cn(queueFrame, 'm-4 flex min-h-0 flex-col')}>
          {timeline}
          <div
            role="region"
            aria-label="Queued skills"
            tabIndex={0}
            className={cn(scrollArea, 'min-h-0 overflow-y-auto overscroll-contain focus-visible:outline-isk')}
          >
            {children}
          </div>
        </div>
      </Dialog>
    </>
  );
}

function Timeline({ queue, now }: { queue: BoardSkillsData['queue']; now: number }) {
  const timeline = queueTimeline(queue, now);
  if (timeline === null) return null;
  return (
    <div className="px-3.5 pt-3 pb-2.5">
      <div className="flex h-2 gap-px overflow-hidden rounded-ctl border border-evb-border bg-evb-track" aria-hidden>
        {timeline.segments.map((segment) => (
          <Segment key={segment.key} segment={segment} />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between font-data text-micro text-muted">
        <span>now</span>
        <span>
          ends {formatUtcDate(timeline.endsAt)} {formatUtcTime(timeline.endsAt)}
        </span>
      </div>
    </div>
  );
}

function Segment({ segment }: { segment: TimelineSegment }) {
  const ref = useStyleProperty<HTMLDivElement>('flex-grow', String(segment.weight));
  return (
    <div
      ref={ref}
      className={cn('min-w-[2px] basis-0', segment.training ? 'bg-evb-bright' : 'bg-evb/55')}
    />
  );
}
