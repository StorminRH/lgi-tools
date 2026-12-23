import { listRecentDomainEvents } from '@/data/domain-events/queries';
import { parseRange, rangeFor } from '../period';
import { SCHEDULED_TASKS_ANCHOR } from '../admin-sections';
import { AdminPageFrame } from '../AdminFrame';
import { AdminSection } from '../AdminSection';
import type { RangeSearchParams } from '../RangeControl';
import { EventLog, FailureLog, loadServiceLevels } from './HealthCards';
import { loadScheduledTasks, ScheduledTaskRows } from './ScheduledTasks';
import { SdeRecovery } from './SdeRecovery';
import { getFeatureFailuresShared, getSdeOperationsShared } from '../shared-reads';
import { ServiceLevelRows } from './ServiceLevelRows';

type HealthSearchParams = Promise<Awaited<RangeSearchParams> & { sde?: string | string[] }>;

const EVENT_LOG_LENGTH = 30;

async function HealthContent({ searchParams }: { searchParams: HealthSearchParams }) {
  const params = await searchParams;
  const range = rangeFor(parseRange(params.range));
  return (
    <>
      <AdminSection
        title="Service levels"
        name="service-levels"
        rows={4}
        reveal={1}
        load={() => loadServiceLevels(range)}
      >
        {(levels) => <ServiceLevelRows rows={levels.rows} details={levels.details} />}
      </AdminSection>
      {/* The overview's Jobs card and attention items link here by this anchor. */}
      <AdminSection
        title="Scheduled tasks"
        name="scheduled-tasks"
        anchor={SCHEDULED_TASKS_ANCHOR}
        rows={12}
        reveal={2}
        load={() => loadScheduledTasks(range)}
      >
        {(tasks) => <ScheduledTaskRows tasks={tasks} />}
      </AdminSection>
      <AdminSection
        title="SDE recovery"
        name="sde-recovery"
        anchor="sde"
        hint="Live"
        rows={6}
        reveal={3}
        load={getSdeOperationsShared}
      >
        {(state) => <SdeRecovery state={state} outcome={params.sde} />}
      </AdminSection>
      <AdminSection
        title="Failures"
        name="failures"
        rows={6}
        reveal={4}
        load={() => getFeatureFailuresShared(range)}
      >
        {(failures) => <FailureLog failures={failures} />}
      </AdminSection>
      <AdminSection
        title="Event log"
        name="event-log"
        rows={6}
        reveal={5}
        load={() => listRecentDomainEvents(EVENT_LOG_LENGTH)}
      >
        {(events) => <EventLog events={events} />}
      </AdminSection>
    </>
  );
}

export default function AdminHealthPage({ searchParams }: { searchParams: HealthSearchParams }) {
  return (
    <AdminPageFrame section="health" fallbackLabel="Service levels">
      <HealthContent searchParams={searchParams} />
    </AdminPageFrame>
  );
}
