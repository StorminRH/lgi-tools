import { and, count, inArray, sql } from 'drizzle-orm';
import { cacheLife } from 'next/cache';
import { db } from '@/db';
import { usageLogs } from './schema';
import { ADMIN_STATS_LIFE, inRange, usageDay } from './sql';
import { FEATURE_ACTIONS, type DateRange } from './types';

const actions = ['page_view', ...FEATURE_ACTIONS] as const;
const labels = {
  page_view: 'Page views',
  site_expanded: 'Site cards expanded',
  multibuy_copied: 'Multibuy lists copied',
  atlas_map_created: 'Atlas maps created',
};

/** Count each browser once per action. Both windows start at the first
 * occurrence in the selected range, not the browser's lifetime first use. */
export async function getEngagement(range: DateRange) {
  'use cache: remote';
  cacheLife(ADMIN_STATS_LIFE);
  const visitor = sql<string>`nullif(${usageLogs.metadata} ->> 'visitor_id', '')`;
  const first = sql`min(${usageLogs.timestamp}) over (partition by ${usageLogs.action}, ${visitor})`;
  const events = db.select({
    action: usageLogs.action,
    visitor: visitor.as('visitor'),
    day: usageDay.as('event_day'),
    first: first.as('first_seen'),
    age: sql`${usageLogs.timestamp} - ${first}`.as('age'),
  }).from(usageLogs).where(and(inRange(range), inArray(usageLogs.action, [...actions]))).as('events');

  const perVisitor = db.select({
    action: events.action,
    visitor: events.visitor,
    volume: count().as('volume'),
    days: sql`count(distinct ${events.day})`.as('days'),
    first: events.first,
    day7: sql`bool_or(${events.age} >= interval '168 hours' and ${events.age} < interval '192 hours')`.as('day7'),
    day30: sql`bool_or(${events.age} >= interval '720 hours' and ${events.age} < interval '744 hours')`.as('day30'),
  }).from(events).groupBy(events.action, events.visitor, events.first).as('per_visitor');

  // A window is complete once it closes by the range end and by the moment the
  // database answers: the range rounds up to the next minute, and the database
  // clock is the one that stamps each event.
  const end = sql`least(${range.to.toISOString()}::timestamptz, now())`;
  const eligible7 = sql`${perVisitor.first} + interval '192 hours' <= ${end}`;
  const eligible30 = sql`${perVisitor.first} + interval '744 hours' <= ${end}`;
  const tally = (condition: ReturnType<typeof sql>) =>
    sql<number>`count(${perVisitor.visitor}) filter (where ${condition})`.mapWith(Number);
  const rows = await db.select({
    action: perVisitor.action,
    total: sql<number>`sum(${perVisitor.volume})`.mapWith(Number),
    browsers: count(perVisitor.visitor),
    repeat: tally(sql`${perVisitor.days} > 1`),
    eligible7: tally(eligible7),
    returned7: tally(sql`${eligible7} and ${perVisitor.day7}`),
    eligible30: tally(eligible30),
    returned30: tally(sql`${eligible30} and ${perVisitor.day30}`),
  }).from(perVisitor).groupBy(perVisitor.action);
  return actions.flatMap((action) => {
    const row = rows.find((item) => item.action === action);
    return row ? [{ ...row, label: labels[action] }] : [];
  });
}
