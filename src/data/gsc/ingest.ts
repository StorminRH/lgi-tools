import { eq } from 'drizzle-orm';
import { chunk } from '@/lib/array';
import type { AnyPgDb, PostgresJsDb } from '@/lib/db-types';
import { excludedSet } from '@/lib/db-upsert';
import { describeFailure, leadFailure, type FailureReason } from '@/lib/failure-reason';
import { reportFailure } from '@/lib/failure-report';
import { formatCount } from '@/lib/format/number';
import { daysBefore, isoDay } from '@/lib/iso-date';
import { NO_RETRIES, type RetryBudget } from '@/lib/retry-budget';
import {
  GSC_INSPECTION_BATCH_SIZE,
  GSC_INSPECTION_URL_LIMIT,
  GSC_SYNC_LIMIT_MS,
  GSC_WINDOW_DAYS,
  UPSERT_CHUNK_ROWS,
  isGscConfigured,
} from './constants';
import { gscSearchAnalytics, gscSitemaps, gscUrlInspection } from './schema';
import {
  inspectUrl, isPassingGscFailure, listSitemaps, querySearchAnalytics, siteUrl, withinLimits, type GscLimits,
} from './source';
import type {
  GscDimension,
  GscSyncSummary,
  IndexStatusApiResult,
  SearchAnalyticsApiRow,
  SitemapApiEntry,
} from './types';

export type SearchAnalyticsRecord = typeof gscSearchAnalytics.$inferInsert;
export type SitemapRecord = typeof gscSitemaps.$inferInsert;
export type UrlInspectionRecord = typeof gscUrlInspection.$inferInsert;

/** Reports one part of a sync that failed and returns the reason to keep. The rest of the sync goes on. */
async function partFailed(step: string, error: unknown, url: string | null = null): Promise<FailureReason> {
  await reportFailure('cron:gsc', step, error, { subject: url });
  return describeFailure(error);
}

function coerceCount(v: string | number | undefined): number {
  if (v === undefined || v === null) return 0;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function parseTimestamp(s: string | undefined): Date | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function searchRowsToRecords(
  apiRows: SearchAnalyticsApiRow[],
  dimension: GscDimension,
  syncedAt: Date,
): SearchAnalyticsRecord[] {
  const records: SearchAnalyticsRecord[] = [];
  for (const row of apiRows) {
    const date = row.keys?.[0];
    if (!date) continue;
    records.push({
      date,
      dimension,
      key: dimension === 'total' ? '' : (row.keys?.[1] ?? ''),
      clicks: Math.round(row.clicks),
      impressions: Math.round(row.impressions),
      position: row.position,
      syncedAt,
    });
  }
  return records;
}

export function sitemapToRecord(entry: SitemapApiEntry, syncedAt: Date): SitemapRecord {
  let submitted = 0;
  for (const c of entry.contents ?? []) {
    submitted += coerceCount(c.submitted);
  }
  return {
    path: entry.path,
    lastSubmitted: parseTimestamp(entry.lastSubmitted),
    lastDownloaded: parseTimestamp(entry.lastDownloaded),
    isPending: entry.isPending ?? false,
    isSitemapsIndex: entry.isSitemapsIndex ?? false,
    type: entry.type ?? null,
    warnings: coerceCount(entry.warnings),
    errors: coerceCount(entry.errors),
    submitted,
    syncedAt,
  };
}

export function indexStatusToRecord(
  url: string,
  status: IndexStatusApiResult | null,
  syncedAt: Date,
  sitemapUrlCount: number,
  inspectionDate = isoDay(syncedAt),
): UrlInspectionRecord {
  return {
    inspectionDate,
    url,
    sitemapUrlCount,
    verdict: status?.verdict ?? null,
    coverageState: status?.coverageState ?? null,
    robotsTxtState: status?.robotsTxtState ?? null,
    indexingState: status?.indexingState ?? null,
    pageFetchState: status?.pageFetchState ?? null,
    lastCrawlTime: parseTimestamp(status?.lastCrawlTime),
    googleCanonical: status?.googleCanonical ?? null,
    userCanonical: status?.userCanonical ?? null,
    crawledAs: status?.crawledAs ?? null,
    syncedAt,
  };
}

function matchesProperty(url: URL, property: string): boolean {
  if (property.startsWith('sc-domain:')) {
    const domain = property.slice('sc-domain:'.length).toLowerCase();
    return url.hostname === domain || url.hostname.endsWith(`.${domain}`);
  }
  const prefix = new URL(property);
  return url.href.startsWith(prefix.href);
}

export function prepareInspectionUrls(urls: string[], property: string): string[] {
  const normalized = new Set<string>();
  for (const raw of urls) {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error(`invalid sitemap URL: ${raw}`);
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new Error(`invalid sitemap URL: ${raw}`);
    }
    if (parsed.hash) throw new Error(`sitemap URL must not contain a fragment: ${raw}`);
    if (!matchesProperty(parsed, property)) {
      throw new Error(`sitemap URL does not belong to GSC property ${property}: ${raw}`);
    }
    normalized.add(parsed.href);
  }
  const prepared = [...normalized].sort((a, b) => a.localeCompare(b));
  if (prepared.length > GSC_INSPECTION_URL_LIMIT) {
    throw new Error(
      `sitemap URL count ${prepared.length} exceeds safe limit ${GSC_INSPECTION_URL_LIMIT}`,
    );
  }
  return prepared;
}

export function missingInspectionUrls(urls: string[], storedUrls: Iterable<string>): string[] {
  const completed = new Set(storedUrls);
  return urls.filter((url) => !completed.has(url));
}

export type InspectionBatchResult = { records: UrlInspectionRecord[]; failures: FailureReason[] };

export async function upsertUrlInspectionRecords(
  db: AnyPgDb,
  records: UrlInspectionRecord[],
): Promise<void> {
  if (records.length === 0) return;
  await db
    .insert(gscUrlInspection)
    .values(records)
    .onConflictDoUpdate({
      target: [gscUrlInspection.inspectionDate, gscUrlInspection.url],
      set: excludedSet(gscUrlInspection, [
        'verdict',
        'coverageState',
        'robotsTxtState',
        'indexingState',
        'pageFetchState',
        'lastCrawlTime',
        'googleCanonical',
        'userCanonical',
        'crawledAs',
        'sitemapUrlCount',
        'syncedAt',
      ]),
    });
}

export type Inspect = (url: string) => Promise<IndexStatusApiResult | null>;

/** One batch, asked for together. A URL that fails is reported and left out. */
async function inspectBatch(
  urls: readonly string[],
  inspect: Inspect,
  toRecord: (url: string, status: IndexStatusApiResult | null) => UrlInspectionRecord,
): Promise<InspectionBatchResult> {
  const records: UrlInspectionRecord[] = [];
  const failures: FailureReason[] = [];
  await Promise.all(urls.map(async (url) => {
    try {
      records.push(toRecord(url, await inspect(url)));
    } catch (err) {
      failures.push(await partFailed('url-inspection', err, url));
    }
  }));
  return { records, failures };
}

/**
 * Saves each batch before asking for the next, so a run that is cut off keeps
 * what it finished. Stops at the deadline, leaving the rest for a later run,
 * so a stalled Google cannot use up the invocation.
 */
export async function inspectUrlsInBatches(
  urls: string[],
  syncedAt: Date,
  sitemapUrlCount: number,
  { inspect, save, deadline }: {
    inspect: Inspect;
    save: (records: UrlInspectionRecord[]) => Promise<void>;
    deadline: number;
  },
): Promise<InspectionBatchResult> {
  const records: UrlInspectionRecord[] = [];
  const failures: FailureReason[] = [];
  for (const [index, group] of chunk(urls, GSC_INSPECTION_BATCH_SIZE).entries()) {
    if (Date.now() >= deadline) {
      const left = urls.length - index * GSC_INSPECTION_BATCH_SIZE;
      failures.push({ reason: `Time ran out with ${formatCount(left, 'URL')} left to inspect`, retryable: true });
      break;
    }
    const batch = await inspectBatch(group, inspect, (url, status) =>
      indexStatusToRecord(url, status, syncedAt, sitemapUrlCount));
    failures.push(...batch.failures);
    await save(batch.records);
    records.push(...batch.records);
  }
  return { records, failures };
}

const SEARCH_PULLS: { storage: GscDimension; apiDimensions: string[] }[] = [
  { storage: 'total', apiDimensions: ['date'] },
  { storage: 'query', apiDimensions: ['date', 'query'] },
  { storage: 'page', apiDimensions: ['date', 'page'] },
];

async function upsertSearchAnalytics(
  db: AnyPgDb,
  records: SearchAnalyticsRecord[],
): Promise<void> {
  for (const batch of chunk(records, UPSERT_CHUNK_ROWS)) {
    await db
      .insert(gscSearchAnalytics)
      .values(batch)
      .onConflictDoUpdate({
        target: [gscSearchAnalytics.date, gscSearchAnalytics.dimension, gscSearchAnalytics.key],
        set: excludedSet(gscSearchAnalytics, ['clicks', 'impressions', 'position', 'syncedAt']),
      });
  }
}

type SurfaceResult = { count: number; failures: FailureReason[] };

async function syncSearchAnalytics(
  db: AnyPgDb,
  startDate: string,
  endDate: string,
  syncedAt: Date,
  limits: GscLimits,
): Promise<SurfaceResult> {
  try {
    const perPull = await Promise.all(
      SEARCH_PULLS.map(async (pull) =>
        searchRowsToRecords(
          await querySearchAnalytics({ startDate, endDate, dimensions: pull.apiDimensions }, limits),
          pull.storage,
          syncedAt,
        ),
      ),
    );
    const records = perPull.flat();
    await upsertSearchAnalytics(db, records);
    return { count: records.length, failures: [] };
  } catch (err) {
    return { count: 0, failures: [await partFailed('search-analytics', err)] };
  }
}

async function syncSitemaps(db: AnyPgDb, syncedAt: Date, limits: GscLimits): Promise<SurfaceResult> {
  try {
    const entries = await withinLimits(limits, listSitemaps);
    if (entries.length === 0) return { count: 0, failures: [] };
    const rows = entries.map((e) => sitemapToRecord(e, syncedAt));
    await db
      .insert(gscSitemaps)
      .values(rows)
      .onConflictDoUpdate({
        target: gscSitemaps.path,
        // `indexed` is left out on purpose: sitemapToRecord never writes it, so
        // copying it from the proposed row would reset it to its default.
        set: excludedSet(gscSitemaps, [
          'lastSubmitted',
          'lastDownloaded',
          'isPending',
          'isSitemapsIndex',
          'type',
          'warnings',
          'errors',
          'submitted',
          'syncedAt',
        ]),
      });
    return { count: rows.length, failures: [] };
  } catch (err) {
    return { count: 0, failures: [await partFailed('sitemaps', err)] };
  }
}

async function syncUrlInspections(
  db: AnyPgDb,
  syncedAt: Date,
  sitemapUrls: string[],
  { retry, deadline }: GscLimits,
): Promise<SurfaceResult> {
  let saved = 0;
  try {
    const urls = prepareInspectionUrls(sitemapUrls, siteUrl());
    const inspectionDate = isoDay(syncedAt);
    const stored = await db
      .select({ url: gscUrlInspection.url })
      .from(gscUrlInspection)
      .where(eq(gscUrlInspection.inspectionDate, inspectionDate));
    const missing = missingInspectionUrls(
      urls,
      stored.map((row) => row.url),
    );
    const { failures } = await inspectUrlsInBatches(missing, syncedAt, urls.length, {
      inspect: (url) => retry.run(() => inspectUrl(url), isPassingGscFailure),
      save: async (records) => {
        await upsertUrlInspectionRecords(db, records);
        saved += records.length;
      },
      deadline,
    });
    return { count: saved, failures };
  } catch (err) {
    return { count: saved, failures: [await partFailed('url-inspection', err)] };
  }
}

/** One reason for the whole run: how many parts failed and the first cause a repeat can fix, or else the first. */
function summarizeFailures(failures: readonly FailureReason[]): FailureReason | undefined {
  const lead = leadFailure(failures);
  return lead && { reason: `${formatCount(failures.length, 'part')} failed: ${lead.reason}`, retryable: lead.retryable };
}

export async function syncGsc(
  database: PostgresJsDb,
  sitemapUrls: string[],
  retry: RetryBudget = NO_RETRIES,
): Promise<GscSyncSummary> {
  const start = Date.now();
  if (!isGscConfigured()) {
    return {
      status: 'skipped',
      reason: 'not_configured',
      searchRows: 0,
      sitemaps: 0,
      urlsInspected: 0,
      errors: [],
      durationMs: Date.now() - start,
    };
  }

  const syncedAt = new Date();
  const endDate = isoDay(syncedAt);
  const startDate = isoDay(daysBefore(syncedAt, GSC_WINDOW_DAYS));

  const limits: GscLimits = { retry, deadline: start + GSC_SYNC_LIMIT_MS };
  const search = await syncSearchAnalytics(database, startDate, endDate, syncedAt, limits);
  const sitemap = await syncSitemaps(database, syncedAt, limits);
  const urls = await syncUrlInspections(database, syncedAt, sitemapUrls, limits);

  const failures = [...search.failures, ...sitemap.failures, ...urls.failures];
  const searchRows = search.count;
  const sitemaps = sitemap.count;
  const urlsInspected = urls.count;

  const anyLanded = searchRows + sitemaps + urlsInspected > 0;
  const status: GscSyncSummary['status'] =
    failures.length === 0 ? 'synced' : anyLanded ? 'partial' : 'failed';

  return {
    status,
    reason: status === 'failed' ? failures[0]?.reason : undefined,
    searchRows,
    sitemaps,
    urlsInspected,
    errors: failures.map((failure) => failure.reason),
    failure: summarizeFailures(failures),
    durationMs: Date.now() - start,
  };
}
