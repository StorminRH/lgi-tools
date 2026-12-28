import { BULK_THRESHOLD, PRICE_SWEEP_RETRIES } from '@/data/market-prices/constants';
import { emitDomainEvent } from '@/data/domain-events/queries';
import type { CronRefreshPricesResponse } from '@/data/market-prices/api-contract';
import { refreshStalePrices } from '@/data/market-prices/cache';
import type { RefreshSummary } from '@/data/market-prices/ingest';
import { MARKET_PRICES_TAG } from '@/data/market-prices/keys';
import { readPriceSourceHealth } from '@/data/market-prices/source-health';
import { WH_SITE_PRICES_TAG } from '@/features/wormhole-sites/live-prices';
import type { CronRouteDeclaration, CronRunOutcome } from '@/composition/pipelines/cron-gate';
import { alertPriceSourceDegradation } from '@/lib/alerts';
import { bestEffort } from '@/lib/best-effort';
import { expireNow } from '@/lib/cache-expiry';

/** The sweep writes every tracked type, so it clears the whole dataset and the wormhole catalogue's share of it. */
function expirePrices(): void {
  expireNow(MARKET_PRICES_TAG);
  expireNow(WH_SITE_PRICES_TAG);
}

/**
 * ESI went into maintenance before or during the sweep. What it did price is
 * published, but the run counts as failed, so net worth is not revalued from
 * prices this sweep never read. It is ESI's outage, not a degraded source.
 */
function pausedSweep(summary: RefreshSummary, lastUpdatedAt: Date): CronRunOutcome<CronRefreshPricesResponse> {
  const { fetched, written } = summary;
  if (written > 0) expirePrices();
  return {
    outcome: 'paused',
    failure: { reason: 'ESI was in maintenance', retryable: true },
    workDone: written > 0,
    telemetry: { ...readPriceSourceHealth(summary).counts, requested: summary.requested, written },
    body: { cached: false, lastUpdatedAt: lastUpdatedAt.toISOString(), fetched, written },
  };
}

export const refreshPricesDeclaration: CronRouteDeclaration<CronRefreshPricesResponse> = {
  name: 'cron:prices',
  action: 'cron_prices',
  capability: 'cron.refresh-prices',
  wakeClass: 'batch',
  retry: {
    requests: PRICE_SWEEP_RETRIES,
    laterToday: { mode: 'recover', primary: '11:36', needsSeconds: 120 },
  },
  record: {
    policy: 'always',
    justification: 'daily batch wakes Neon by design and preserves skipped refresh history',
  },
  lock: {
    mode: 'none',
    justification: 'the sole bulk writer races safely with last-write-wins on-demand refreshes',
  },
  work: async ({ database, record, retry }) => {
    const result = await refreshStalePrices(database, retry);

    if (result.status === 'cached') {
      return {
        outcome: 'skipped',
        workDone: false,
        telemetry: { reason: result.reason },
        body: {
          cached: true,
          lastUpdatedAt: result.lastUpdatedAt?.toISOString() ?? null,
        },
      };
    }

    const { summary } = result;
    if (summary.paused) return pausedSweep(summary, result.lastUpdatedAt);
    // A halted region dump has no usable pages. Per-type conditional
    // reads can legitimately return no prices when all books are current.
    if (summary.requested >= BULK_THRESHOLD && summary.fetched === 0) {
      throw new Error('Market region dump unavailable');
    }

    // Outside a request, so the sweep clears the price tags itself once its rows and metas are written.
    expirePrices();

    const { counts, degraded } = readPriceSourceHealth(summary);
    emitDomainEvent({
      eventType: 'price_refresh_finished',
      metadata: {
        outcome: degraded ? 'degraded' : 'completed',
        ...counts,
        written: summary.written,
        durationMs: summary.durationMs,
      },
    });

    if (degraded) {
      await record('price_source_degraded', { caller: 'cron', ...counts });
      await bestEffort('cron:prices', 'degradation alert', null, () =>
        alertPriceSourceDegradation(counts),
      );
    }

    return {
      outcome: 'refreshed',
      workDone: true,
      telemetry: { ...counts, written: summary.written },
      body: {
        cached: false,
        lastUpdatedAt: result.lastUpdatedAt.toISOString(),
        fetched: summary.fetched,
        written: summary.written,
      },
    };
  },
};
