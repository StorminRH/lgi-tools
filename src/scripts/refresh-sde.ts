import './load-env';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { summarizeMarketPricesRowCount } from '@/composition/pipelines/sde-pipeline';
import { installFromZip, refreshSde, rollbackSde } from '@/composition/pipelines/sde-refresh';
import { pendingSdeExpiry, readSdeGenerations, type SdeGenerations } from '@/data/eve-data/sde-state';
import { resolveLockConnectionUrl } from '@/db';
import type { PostgresJsDb } from '@/lib/db-types';
import { readEnv, vercelProtectionBypassHeaders } from '@/lib/env';
import { fetchWithTimeout } from '@/lib/fetch-with-timeout';
import { sleep } from '@/lib/retry';
import { isLocalUrl } from '@/lib/url-safety';
import { createScriptClient, runScript } from './script-runtime';

const STAGING = 'https://staging.lgi.tools';
const CACHE_ROUTE = '/api/cron/refresh-sde';
const CACHE_PENDING = `Pending. Run the authenticated POST ${CACHE_ROUTE} on this deployment to expire caches.`;

function trustedOrigin(value: string): string | undefined {
  const origin = value.replace(/\/$/, '');
  if (origin === 'https://lgi.tools' || origin === STAGING) return origin;
  if (isLocalUrl(origin, ['http:', 'https:']) && new URL(origin).origin === origin) return origin;
}

async function requestExpiry(origin: string, secret: string): Promise<boolean> {
  const response = await fetchWithTimeout(new URL(CACHE_ROUTE, origin).href, {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${secret}`,
      ...(origin === STAGING ? vercelProtectionBypassHeaders() : {}),
    },
  });
  return response.ok && (await response.json()).status === 'cache-only';
}

/** Next records expiry after the response closes. Confirm it on the publishing database. */
async function confirmExpiry(db: PostgresJsDb, expected: SdeGenerations): Promise<boolean> {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (attempt) await sleep(200);
    const state = await readSdeGenerations(db);
    if (state.generation !== expected.generation || state.statusRevision !== expected.statusRevision) return false;
    if (pendingSdeExpiry(state) === null) return true;
  }
  return false;
}

/** Asks the deployment to expire what this command left out of date, if anything. */
async function expireCaches(db: PostgresJsDb) {
  const expected = await readSdeGenerations(db).catch(() => undefined);
  if (expected && pendingSdeExpiry(expected) === null) return undefined;
  const origin = trustedOrigin(readEnv('SDE_DEPLOYMENT_URL') ?? '');
  const secret = readEnv('CRON_SECRET');
  if (!origin || !secret || !expected) return CACHE_PENDING;
  try {
    if (await requestExpiry(origin, secret) && await confirmExpiry(db, expected)) return 'Expired.';
  } catch {
    // The publication already committed. Never log the request, response or transport error.
  }
  return CACHE_PENDING;
}

async function applyManualSde(db: PostgresJsDb, args: readonly string[]) {
  const zip = args.includes('--zip');
  if (args.includes('--rollback')) {
    if (zip || args.includes('--force')) throw new Error('Use --rollback alone');
    return rollbackSde(db);
  }
  const keepCache = args.includes('--keep-cache');
  const result = zip
    ? await installFromZip(db, keepCache)
    : await refreshSde(db, { policy: args.includes('--force') ? 'force' : 'automatic', keepCache });
  if (result.status === 'remote-unreachable') {
    throw new Error('CCP SDE manifest unavailable. The installed release has not changed.');
  }
  const { status, storedVersion, remoteVersion, summary } = result;
  const marketPrices = summary ? await summarizeMarketPricesRowCount(db) : undefined;
  return { status, storedVersion, remoteVersion, summary, marketPrices };
}

export function runManualSde(args: readonly string[]): void {
  const client = createScriptClient(resolveLockConnectionUrl(), { max: 2 });
  const db = drizzle(client);

  async function main() {
    const report = await applyManualSde(db, args).catch(async (error: unknown) => {
      // A failed import still records its status, which readers show.
      const cache = await expireCaches(db);
      if (cache) console.warn(`SDE caches: ${cache}`);
      throw error;
    });
    const cache = await expireCaches(db);
    console.log(JSON.stringify({ ...report, cache }, null, 2));
  }

  runScript(main, { client });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runManualSde(process.argv.slice(2));
}
