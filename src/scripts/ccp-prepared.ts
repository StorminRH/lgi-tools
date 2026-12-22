import './load-env';
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import { checkSdeAssets } from '@/composition/pipelines/check-sde-assets';
import { resolveLockConnectionUrl } from '@/db';
import { isLocalUrl } from '@/lib/url-safety';
import { createScriptClient, runScript } from './script-runtime';

const url = resolveLockConnectionUrl();
if (!isLocalUrl(url, ['postgres:', 'postgresql:'])) throw new Error('Use a local PostgreSQL database.');
const client = createScriptClient(url, { max: 1 });

async function main() {
  const seed = process.argv[2] ?? randomUUID();
  console.log('Manufacturing draw seed', seed);
  const result = await drizzle(client).transaction(tx => checkSdeAssets(tx, seed), {
    isolationLevel: 'repeatable read', accessMode: 'read only',
  });
  console.log(result);
}

runScript(main, { client });
