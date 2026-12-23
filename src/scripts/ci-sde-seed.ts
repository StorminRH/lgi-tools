import './load-env';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { readEnv, requireEnv } from '@/lib/env';
import { refreshSde } from '@/composition/pipelines/sde-refresh';
import { getSdeManifest, SdeUnavailable } from '@/data/eve-data/http-manifest';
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
    console.warn('Incomplete or mismatched SDE seed.');
  } catch (err) {
    console.warn('SDE seed restore failed.', err);
  }
  return false;
}

// Actions retains one dump. A local cache can also contain older releases.
function cachedFingerprint(directory: string, sourceHash: string) {
  if (!existsSync(directory)) return;
  const candidates = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && /^sde-[a-f0-9]{64}-[a-f0-9]{12}\.dump$/.test(entry.name)
      && entry.name.endsWith(`-${sourceHash}.dump`))
    .map(entry => ({
      fingerprint: entry.name.split('-')[1],
      modified: statSync(join(directory, entry.name)).mtimeMs,
    }));
  return candidates.sort((a, b) => b.modified - a.modified)[0]?.fingerprint;
}

async function main(): Promise<void> {
  const manifest = await getSdeManifest().catch(error => {
    if (!(error instanceof SdeUnavailable)) throw error;
    return null;
  });
  const plan = prepareSdeSeedRun({
    argv: process.argv.slice(2),
    cacheDirEnv: readEnv('SDE_SEED_CACHE_DIR'),
    sourceContents: await readSeedSourceContents(),
    fingerprint: manifest?.fingerprint,
    cachedFingerprint,
    dumpExists: existsSync,
  });
  const db = drizzle(client);
  const target = parseSdeSeedPgTarget(databaseUrl);
  const { cacheDir, sourceHash } = plan;
  const restored = plan.action === 'restore' && await tryRestore(db, plan.cacheDir, plan.fingerprint, sourceHash, target);
  if (!manifest) {
    if (!restored) throw new Error('CCP SDE unavailable and no verified seed for this importer.');
    console.warn('CCP SDE unavailable. Using a verified cached seed without checking freshness.');
    return;
  }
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
