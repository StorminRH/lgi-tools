import './load-env';
import { drizzle } from 'drizzle-orm/postgres-js';
import { refreshStalePrices } from '../data/market-prices/cache';
import { PRICE_SWEEP_RETRIES } from '../data/market-prices/constants';
import { refreshPrices } from '../data/market-prices/ingest';
import { getPrices } from '../data/market-prices/queries';
import { resolveLockConnectionUrl } from '@/db';
import { createRetryBudget } from '@/lib/retry-budget';
import { parseArgs } from './refresh-prices-args';
import { createScriptClient, runScript } from './script-runtime';

const mode = parseArgs(process.argv.slice(2));

const client = createScriptClient(resolveLockConnectionUrl(), { max: 5 });

async function main() {
  const db = drizzle(client);

  if (mode.kind === 'explicit') {
    const summary = await refreshPrices(db, mode.ids, createRetryBudget(PRICE_SWEEP_RETRIES));
    console.log('Refresh complete (explicit IDs, no cache).');
    console.log(JSON.stringify(summary, null, 2));

    const map = await getPrices(mode.ids);
    const readback = mode.ids.map((id) => map.get(id) ?? { typeId: id, missing: true });
    console.log('Read-back via getPrices:');
    console.log(
      JSON.stringify(readback, (_key, value) => (typeof value === 'bigint' ? Number(value) : value), 2),
    );
    return;
  }

  const result = await refreshStalePrices(db, createRetryBudget(PRICE_SWEEP_RETRIES));
  if (result.status === 'cached') {
    console.log('Nothing stale — no Fuzzwork call.');
    console.log(JSON.stringify({
      lastUpdatedAt: result.lastUpdatedAt?.toISOString() ?? null,
    }, null, 2));
    return;
  }

  console.log('Refresh complete.');
  console.log(JSON.stringify({
    lastUpdatedAt: result.lastUpdatedAt.toISOString(),
    ...result.summary,
  }, null, 2));
}

runScript(main, { client });
