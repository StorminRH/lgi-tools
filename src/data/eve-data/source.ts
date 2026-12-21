import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rename, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import yauzl from 'yauzl';
import type { Entry } from 'yauzl';
import { z } from 'zod';
import { OUTBOUND_USER_AGENT } from '@/config/user-agent';
import {
  fetchWithTimeout,
  SDE_DOWNLOAD_TIMEOUT_MS,
} from '@/lib/fetch-with-timeout';

s/buildNumber: z.number()/buildNumber: z.int().positive()/
import { downloadHttpTables } from './http-download';
import type { SdeManifest } from './http-manifest';
import { SDE_JSONL_NAMES, type SdeJsonlPaths } from './sde-tables';
export type { SdeJsonlPaths } from './sde-tables';

const CCP_SDE_BASE = 'https://developers.eveonline.com/static-data';

const CCP_SDE_LATEST_ZIP_URL = `${CCP_SDE_BASE}/eve-online-static-data-latest-jsonl.zip`;

/** Pipes `source` into a `.tmp` sibling and renames it onto `dest`, removing the partial file and rethrowing when the pipe fails. */
async function pipeToFileAtomic(source: Readable, dest: string): Promise<void> {
  const tmp = `${dest}.tmp`;
  try {
    await pipeline(source, createWriteStream(tmp));
    await rename(tmp, dest);
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
}

async function downloadZipTo(dest: string): Promise<void> {
  const signal = AbortSignal.timeout(SDE_DOWNLOAD_TIMEOUT_MS);
  const res = await fetchWithTimeout(
    CCP_SDE_LATEST_ZIP_URL,
    { cache: 'no-store', signal, headers: { 'User-Agent': OUTBOUND_USER_AGENT } },
    SDE_DOWNLOAD_TIMEOUT_MS,
  );
  if (!res.ok || !res.body) {
    throw new Error(
      `Fetch failed for SDE JSONL zip: ${res.status} ${res.statusText}`,
    );
  }
  await pipeToFileAtomic(
    Readable.fromWeb(res.body as unknown as NodeWebReadableStream<Uint8Array>, { signal }),
    dest,
  );
}

async function extractEntries(
  zipPath: string,
  paths: SdeJsonlPaths,
  metadata: string,
): Promise<void> {
  const remaining = new Map<string, string>(
    SDE_JSONL_NAMES.map((name) => [`${name}.jsonl`, paths[name]]),
  );

  remaining.set('_sde.jsonl', metadata);
  await new Promise<void>((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        reject(openErr ?? new Error('yauzl: failed to open zip'));
        return;
      }

      const fail = (err: unknown) => {
        zipfile.close();
        reject(err);
      };

      zipfile.on('error', fail);

      zipfile.on('entry', (entry: Entry) => {
        const dest = remaining.get(entry.fileName);
        if (!dest) {
          zipfile.readEntry();
          return;
        }
        zipfile.openReadStream(entry, (rsErr, readStream) => {
          if (rsErr || !readStream) {
            fail(rsErr ?? new Error('yauzl: failed to open read stream'));
            return;
          }
          readStream.on('error', fail);
          pipeToFileAtomic(readStream, dest)
            .then(() => {
              remaining.delete(entry.fileName);
              if (remaining.size === 0) {
                zipfile.close();
                resolve();
              } else {
                zipfile.readEntry();
              }
            })
            .catch(fail);
        });
      });

      zipfile.on('end', () => {
        if (remaining.size > 0) {
          reject(
            new Error(
              `SDE zip missing expected entries: ${[...remaining.keys()].join(', ')}`,
            ),
          );
        } else {
          resolve();
        }
      });

      zipfile.readEntry();
    });
  });
}

const sdeBuildRecord = z.object({
  _key: z.literal('sde'),
  buildNumber: z.number(),
});

export function parseSdeBuildNumber(body: string): string | null {
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const result = sdeBuildRecord.safeParse(parsed);
    if (result.success) return String(result.data.buildNumber);
  }
  return null;
}

/** A ZIP recovery is deliberately unverified. Never associate a mutable
 * latest ZIP with a fingerprint fetched separately from the HTTP API. */
async function readLegacyZip(directory: string, paths: SdeJsonlPaths) {
  const zip = join(directory, 'sde-jsonl.zip');
  const metadata = join(directory, '_sde.jsonl');
  await downloadZipTo(zip);
  await extractEntries(zip, paths, metadata);
  await unlink(zip);
  const build = parseSdeBuildNumber(await readFile(metadata, 'utf8'));
  if (!build) throw new Error('Invalid SDE archive metadata');
  return build;
}

export async function downloadSdeJsonl(manifest: SdeManifest | null) {
  const directory = await mkdtemp(join(tmpdir(), `lgi-sde-${manifest?.release ?? 'zip'}-`));
  const paths = Object.fromEntries(
    SDE_JSONL_NAMES.map(name => [name, join(directory, `${name}.jsonl`)]),
  ) as SdeJsonlPaths;
  try {
    if (manifest) await downloadHttpTables(manifest, paths);
    const build = manifest?.build ?? await readLegacyZip(directory, paths);
    return { directory, paths, build };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
