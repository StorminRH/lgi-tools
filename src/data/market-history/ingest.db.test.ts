import { asc } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { daysBefore, isoDay } from '@/lib/iso-date';
import { HISTORY_RETENTION_DAYS } from './constants';
import { persistHistory } from './ingest';
import { historyKey } from './keys';
import { marketHistory, marketHistoryMeta } from './schema';
import type { HistoryDailyRow, RawHistory } from './types';

const harness = await createDbTestHarness({
  schema: 'test_market_history_ingest',
  tables: ['market_history', 'market_history_meta'],
  steerDbProxy: true,
  resetBetweenTests: 'delete',
});

const NOW = new Date();
const EXPIRES = NOW.getTime() + 3_600_000;

function day(daysAgo: number, volume = 1n): HistoryDailyRow {
  return { date: isoDay(daysBefore(NOW, daysAgo)), average: 5, highest: 6, lowest: 4, volume, orderCount: 2 };
}

function series(typeId: number, rows: HistoryDailyRow[], expiresAt: number | null = EXPIRES): RawHistory {
  return {
    typeId,
    rows,
    meta: { key: historyKey(typeId), expiresAt, etags: [], lastModified: null, checkedAt: NOW.getTime() },
    source: 'esi',
  };
}

const storedDays = () =>
  harness.db
    .select({ typeId: marketHistory.typeId, date: marketHistory.date, volume: marketHistory.volume })
    .from(marketHistory)
    .orderBy(asc(marketHistory.typeId), asc(marketHistory.date));

test.skipIf(!harness.reachable)('writes several series together, trims past retention and stamps each marker', async () => {
  const expired = HISTORY_RETENTION_DAYS + 5;
  await harness.db.insert(marketHistory).values([{ typeId: 34, ...day(expired) }, { typeId: 34, ...day(1, 10n) }]);

  await expect(persistHistory([
    series(35, [day(2)], null),
    series(34, [day(expired + 1), day(2), day(1, 9_007_199_254_740_993n)]),
  ])).resolves.toEqual({ written: 3 });

  expect(await storedDays()).toEqual([
    { typeId: 34, date: day(2).date, volume: 1n },
    { typeId: 34, date: day(1).date, volume: 9_007_199_254_740_993n },
    { typeId: 35, date: day(2).date, volume: 1n },
  ]);
  const markers = await harness.db.select().from(marketHistoryMeta).orderBy(asc(marketHistoryMeta.typeId));
  expect(markers.map(({ typeId, staleAfter }) => [typeId, staleAfter?.getTime()])).toEqual([
    [34, EXPIRES],
    // With no Expires the series is due again at once.
    [35, NOW.getTime()],
  ]);
});

test.skipIf(!harness.reachable)('writes nothing at all when one series is bad', async () => {
  const twice = [day(1), day(1)];
  await expect(persistHistory([series(34, [day(1)]), series(35, twice)])).rejects.toThrow();
  expect(await storedDays()).toEqual([]);
  await expect(persistHistory([])).resolves.toEqual({ written: 0 });
});
