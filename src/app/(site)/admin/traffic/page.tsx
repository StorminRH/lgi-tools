import { StaticTable, type StaticTableColumn } from '@/components/ui/static-table';
import { getEngagement } from '@/data/telemetry/engagement';
import { DistributionBars } from '@/components/ui/distribution-bars';
import { EmptyState } from '@/components/ui/empty-state';
import { CardLink } from '@/components/ui/text-link';
import { parseRange, previousRange, rangeFor, type RangeKey } from '../period';
import { adminHref } from '../admin-sections';
import { ActivityChart } from '../ActivityChart';
import { AdminPageFrame } from '../AdminFrame';
import { AdminSection } from '../AdminSection';
import { loadActivityView } from '../load-activity';
import type { RangeSearchParams } from '../RangeControl';
import { loadTrafficRankings, loadVisitors, VisitorsBody } from './TrafficCards';

// Three cards over one rankings read: each list and the total its shares are of.
const RANKINGS = [
  {
    title: 'Top pages',
    name: 'top-pages',
    list: 'topPages',
    total: 'views',
    empty: 'No page-view events in this range.',
    ariaLabel: 'Top pages by views',
    wide: true,
    hint: undefined,
  },
  {
    title: 'Entry pages',
    name: 'entry-pages',
    list: 'topEntryPages',
    total: 'entries',
    empty: 'No session entry events in this range.',
    ariaLabel: 'Top entry pages by sessions',
    wide: false,
    hint: undefined,
  },
  {
    title: 'Referrers',
    name: 'referrers',
    list: 'topReferrers',
    total: 'referrals',
    empty: 'No external referrers in this range.',
    ariaLabel: 'Top referrers by page views',
    wide: false,
    // Search opens at the range this page is showing.
    hint: (rangeKey: RangeKey) => (
      <CardLink href={adminHref('search', { range: rangeKey })}>Search console</CardLink>
    ),
  },
] as const;

function retention(returned: number, eligible: number) {
  return eligible === 0 ? '—' : `${returned} / ${eligible}`;
}

const engagementColumns = [
  { key: 'action', label: 'Action', rowHeader: true, render: (row) => row.label },
  { key: 'total', label: 'Events', align: 'right', render: (row) => row.total },
  { key: 'browsers', label: 'Browsers', align: 'right', render: (row) => row.browsers },
  { key: 'repeat', label: 'Multiple days', align: 'right', render: (row) => row.repeat },
  { key: 'week', label: 'Day 7', align: 'right', render: (row) => retention(row.returned7, row.eligible7) },
  { key: 'month', label: 'Day 30', align: 'right', render: (row) => retention(row.returned30, row.eligible30) },
] satisfies readonly StaticTableColumn<Awaited<ReturnType<typeof getEngagement>>[number]>[];

async function TrafficContent({ searchParams }: { searchParams: RangeSearchParams }) {
  const rangeKey = parseRange((await searchParams).range);
  const range = rangeFor(rangeKey);
  const previous = previousRange(rangeKey, range);
  return (
    <>
      <AdminSection
        title="Activity"
        name="traffic-activity"
        rows={4}
        reveal={1}
        load={() => loadActivityView(range, previous)}
      >
        {(activity) => <ActivityChart activity={activity} />}
      </AdminSection>
      {/* Cards keep their own heights: a short list does not stretch to a long one. */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {RANKINGS.map((ranking) => (
          <AdminSection
            key={ranking.name}
            title={ranking.title}
            name={ranking.name}
            hint={ranking.hint?.(rangeKey)}
            rows={ranking.wide ? 8 : 5}
            reveal={2}
            slotClassName={ranking.wide ? 'lg:col-span-2' : undefined}
            load={() => loadTrafficRankings(range, previous)}
          >
            {({ lists, totals }) =>
              lists[ranking.list].length === 0 ? (
                <EmptyState>{ranking.empty}</EmptyState>
              ) : (
                <DistributionBars rows={lists[ranking.list]} total={totals[ranking.total]} ariaLabel={ranking.ariaLabel} />
              )
            }
          </AdminSection>
        ))}
      </div>
      <AdminSection
        title="Visitors & users"
        name="visitors"
        rows={4}
        reveal={3}
        hint={<CardLink href={adminHref('users')}>Users &amp; roles</CardLink>}
        load={() => loadVisitors(range, previous)}
      >
        {(visitors) => <VisitorsBody visitors={visitors} />}
      </AdminSection>
      <AdminSection title="Feature use and retention" name="feature-retention" reveal={4}
        load={() => getEngagement(range)}>
        {(rows) => rows.length === 0 ? <EmptyState>No activity in this range.</EmptyState> : (
          <div className="overflow-x-auto px-3.5 py-3">
            <StaticTable
              columns={engagementColumns}
              rows={rows}
              getRowKey={(row) => row.action}
              ariaLabel="Feature use and retention"
            />
            <p className="mt-3 text-micro text-muted">
              Multiple days counts browsers active on at least two UTC dates. Day 7 and Day 30 show
              browsers repeating the action during that 24-hour window after first use in this range,
              out of browsers with a complete window. Choose 90 days to see Day 30.
              Events without a browser ID count only toward totals.
            </p>
          </div>
        )}
      </AdminSection>
    </>
  );
}

export default function AdminTrafficPage({ searchParams }: { searchParams: RangeSearchParams }) {
  return (
    <AdminPageFrame section="traffic" fallbackLabel="Activity">
      <TrafficContent searchParams={searchParams} />
    </AdminPageFrame>
  );
}
