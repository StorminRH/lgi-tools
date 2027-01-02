import { and, inArray, lt } from 'drizzle-orm';
import { db, runAtomically } from '@/db';
import { chunk } from '@/lib/array';
import { retentionCutoffDay, type BatchedDeleteResult } from '@/lib/batched-delete';
import { excludedSet } from '@/lib/db-upsert';
import { daysBefore } from '@/lib/iso-date';
import { HISTORY_RETENTION_DAYS } from './constants';
import { marketHistory, marketHistoryMeta } from './schema';
import type { RawHistory } from './types';
import type { AnyPgDb } from '@/lib/db-types';

const UPSERT_CHUNK_SIZE = 1000;
const PRUNE_TYPE_CHUNK_SIZE = 100;

/**
 * A refresh trims its own type; this trims the types that have not refreshed in
 * the last day, a chunk of types at a time through the (type_id, date) key.
 */
export async function pruneStaleMarketHistory(
  database: AnyPgDb,
  now: Date = new Date(),
  deadline = Number.POSITIVE_INFINITY,
): Promise<BatchedDeleteResult> {
  const cutoff = retentionCutoffDay(HISTORY_RETENTION_DAYS, now);
  const stale = await database
    .select({ typeId: marketHistoryMeta.typeId })
    .from(marketHistoryMeta)
    .where(lt(marketHistoryMeta.updatedAt, daysBefore(now, 1)));
  let deleted = 0;
  for (const typeIds of chunk(stale.map((row) => row.typeId), PRUNE_TYPE_CHUNK_SIZE)) {
    if (Date.now() >= deadline) return { deleted, finished: false };
    const rows = await database
      .delete(marketHistory)
      .where(and(inArray(marketHistory.typeId, typeIds), lt(marketHistory.date, cutoff)))
      .returning({ typeId: marketHistory.typeId });
    deleted += rows.length;
  }
  return { deleted, finished: true };
}

/**
 * Writes several types' fetched series in one atomic request: their rows, the
 * trim of days past retention, and each type's marker, stamped stale at CCP's
 * expiry (the fetch time when ESI sent none, so it is due again at once).
 * Every write lands or none does. Types go in id order, so two writers that
 * share some touch their rows in the same order.
 */
export async function persistHistory(series: readonly RawHistory[]): Promise<{ written: number }> {
  if (series.length === 0) return { written: 0 };
  const updatedAt = new Date();
  const cutoff = retentionCutoffDay(HISTORY_RETENTION_DAYS, updatedAt);
  const ordered = [...series].sort((a, b) => a.typeId - b.typeId);
  const rows = ordered.flatMap(({ typeId, rows: days }) =>
    days.filter((day) => day.date >= cutoff).map((day) => ({ typeId, ...day })),
  );

  await runAtomically([
    ...chunk(rows, UPSERT_CHUNK_SIZE).map((batch) =>
      db
        .insert(marketHistory)
        .values(batch)
        .onConflictDoUpdate({
          target: [marketHistory.typeId, marketHistory.date],
          set: excludedSet(marketHistory, ['average', 'highest', 'lowest', 'volume', 'orderCount']),
        }),
    ),
    db
      .delete(marketHistory)
      .where(and(inArray(marketHistory.typeId, ordered.map((r) => r.typeId)), lt(marketHistory.date, cutoff))),
    db
      .insert(marketHistoryMeta)
      .values(ordered.map(({ typeId, meta, source }) => ({
        typeId,
        updatedAt,
        staleAfter: new Date(meta.expiresAt ?? meta.checkedAt),
        source,
      })))
      .onConflictDoUpdate({
        target: marketHistoryMeta.typeId,
        set: excludedSet(marketHistoryMeta, ['updatedAt', 'staleAfter', 'source']),
      }),
  ]);

  return { written: rows.length };
}
