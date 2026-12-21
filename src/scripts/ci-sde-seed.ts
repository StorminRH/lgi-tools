import './load-env';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { readEnv, requireEnv } from '@/lib/env';
import { refreshSde } from '@/composition/pipelines/sde-refresh';
import { getSdeManifest } from '@/data/eve-data/http-manifest';
import type { PostgresJsDb } from '@/lib/db-types';
import { createScriptClient, runScript } from './script-runtime';
import { seedMatchesManifest } from './sde-ingest-io';
import {
  SDE_SEED_SOURCE_FILES,
  type DockerPgCommand,
  type SdeSeedPgTarget,
  buildSdeDumpDockerCommand,
  buildSdeRestoreDockerCommand,
  parseSdeSeedPgTarget,
  prepareSdeSeedRun,
  sdeSeedAnalyzeSql,
  sdeSeedDumpFileName,
} from './sde-seed-cache';

const execFileAsync = promisify(execFile);
const databaseUrl = requireEnv('DATABASE_URL');
const client = createScriptClient(databaseUrl, { max: 1 });

async function readSeedSourceContents(): Promise<Record<string, string>> {
  const entries = await Promise.all(
    SDE_SEED_SOURCE_FILES.map(async (path) => {
      const body = await readFile(path, 'utf8');
      return [path, body] as const;
    }),
  );
  return Object.fromEntries(entries);
}

async function runDockerPg(command: DockerPgCommand): Promise<void> {
  await execFileAsync(command.file, command.args, {
    env: { ...process.env, ...command.env },
  });
}

async function writeDump(
  cacheDir: string,
  fingerprint: string,
  sourceHash: string,
  target: SdeSeedPgTarget,
): Promise<void> {
  const fileName = sdeSeedDumpFileName(fingerprint, sourceHash);
  const tmpName = `${fileName}.tmp`;
  const finalPath = join(cacheDir, fileName);
  const tmpHostPath = join(cacheDir, tmpName);
  await unlink(tmpHostPath).catch(() => undefined);
  try {
    await runDockerPg(buildSdeDumpDockerCommand(cacheDir, tmpName, target));
    await rename(tmpHostPath, finalPath);
    console.log(`SDE seed dump written (${fileName}).`);
  } catch (err) {
    await unlink(tmpHostPath).catch(() => undefined);
    console.warn('SDE seed dump skipped (sidecar is populated):', err);
  }
}

async function tryRestore(
  db: PostgresJsDb,
  cacheDir: string,
  fingerprint: string,
  sourceHash: string,
  target: SdeSeedPgTarget,
): Promise<boolean> {
  const fileName = sdeSeedDumpFileName(fingerprint, sourceHash);
  try {
    await runDockerPg(buildSdeRestoreDockerCommand(cacheDir, fileName, target));
    await db.execute(sql.raw(sdeSeedAnalyzeSql()));
    if (await seedMatchesManifest(db, fingerprint)) {
      console.log(`SDE seed restored (${fileName}).`);
      return true;
    }
    console.warn('Incomplete or mismatched SDE seed. Ingesting from CCP.');
  } catch (err) {
    console.warn('SDE seed restore failed. Ingesting from CCP.', err);
  }
  return false;
}

async function main(): Promise<void> {
  const manifest = await getSdeManifest();
  const { action, cacheDir, sourceHash } = prepareSdeSeedRun({
    argv: process.argv.slice(2),
    cacheDirEnv: readEnv('SDE_SEED_CACHE_DIR'),
    sourceContents: await readSeedSourceContents(),
    fingerprint: manifest.fingerprint,
    dumpExists: existsSync,
  });
  const db = drizzle(client);
  const target = parseSdeSeedPgTarget(databaseUrl);
  const restored = action === 'restore' && await tryRestore(db, cacheDir, manifest.fingerprint, sourceHash, target);
  // Even a matching dump may need to acknowledge a newer release of the same tables.
  const result = await refreshSde(db, { policy: 'seed', manifest, force: !restored });
  if (!result.manifest || result.status === 'remote-unreachable') {
    throw new Error('Could not install the CCP SDE seed.');
  }
  const { release, fingerprint } = result.manifest;
  console.log(JSON.stringify({ status: result.status, release, ingest: result.ingest }, null, 2));

  // An expired release may have restarted with a different manifest.
  if (cacheDir && result.status === 'reingested') {
    await writeDump(cacheDir, fingerprint, sourceHash, target);
  }
}

runScript(main, { client });
