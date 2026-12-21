import './load-env';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { summarizeMarketPricesRowCount } from '@/composition/pipelines/sde-pipeline';
import { refreshSde } from '@/composition/pipelines/sde-refresh';
import { resolveLockConnectionUrl } from '@/db';
import { ADVISORY_LOCKS, withAdvisoryLock } from '@/db/advisory-lock';
import { createScriptClient, runScript } from './script-runtime';

export function runManualSde(args: readonly string[]): void {
  const client = createScriptClient(resolveLockConnectionUrl(), { max: 2 });
  const db = drizzle(client);
  const zip = args.includes('--zip');

  async function main() {
    const outcome = await withAdvisoryLock(client, ADVISORY_LOCKS.sdeIngest, async () => {
      const result = await refreshSde(db, {
        force: zip || args.includes('--force'),
        keepCache: args.includes('--keep-cache'),
        zip,
      });
      if (result.status === 'remote-unreachable') {
        throw new Error('CCP SDE manifest unavailable. The installed release has not changed.');
      }
      const { status, storedVersion, remoteVersion, summary } = result;
      const marketPrices = summary ? await summarizeMarketPricesRowCount(db) : undefined;
      console.log(JSON.stringify({ status, storedVersion, remoteVersion, summary, marketPrices }, null, 2));
    });
    if (outcome.busy) {
      console.log('Could not acquire advisory lock — another ingest in flight. Aborting.');
    }
  }

  runScript(main, { client });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runManualSde(process.argv.slice(2));
}
