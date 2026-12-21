import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { OUTBOUND_USER_AGENT } from '@/config/user-agent';
import { errorMessage } from '@/lib/failure';
import { fetchWithTimeout, SDE_HTTP_TABLES_TIMEOUT_MS } from '@/lib/fetch-with-timeout';
import { entityTag } from '@/platform/esi/headers';
import type { SdeManifest } from './http-manifest';
import { normalizeSdeRow } from './http-normalize';
import { SDE_JSONL_NAMES, type SdeJsonlName, type SdeJsonlPaths } from './sde-tables';

const DOWNLOAD_CONCURRENCY = 4;
// Bound the unfinished row even when a broken response contains no newlines.
const MAX_LINE_LENGTH = 8 * 1024 * 1024;

export class ExpiredSdeRelease extends Error {}
export class IncompleteSdeTransfer extends Error {}

function validateResponse(response: Response, table: SdeManifest['tables'][SdeJsonlName]): void {
  if (response.status === 404 || response.status === 410) {
    throw new ExpiredSdeRelease(`SDE release unavailable at ${table.url} (HTTP ${response.status})`);
  }
  if (response.status !== 200) {
    if (response.ok || [408, 425, 429].includes(response.status) || response.status >= 500) {
      throw new IncompleteSdeTransfer(`HTTP ${response.status}`);
    }
    throw new Error(`HTTP ${response.status}`);
  }
  // CCP can change the CDN path. A redirect must still prove table identity.
  const etag = entityTag(response.headers)?.replace(/^W\//, '');
  if (response.url && response.url !== table.url) {
    if (new URL(response.url).origin !== new URL(table.url).origin || !etag) {
      throw new Error('Unverified SDE table redirect');
    }
  }
  if (etag && etag !== `"${table.version}"`) throw new Error('SDE table version mismatch');
}

function normalizeLine(name: SdeJsonlName, line: string, keys: Set<unknown>): string {
  if (line.length > MAX_LINE_LENGTH) throw new Error('SDE row too large');
  const row = normalizeSdeRow(name, JSON.parse(line));
  if (keys.has(row._key)) throw new Error(`Duplicate SDE key ${row._key}`);
  keys.add(row._key);
  return JSON.stringify(row) + '\n';
}

/** Node fetch decodes gzip. Decode UTF-8 incrementally, preserving split
 * characters and lines while letting the output file apply backpressure. */
async function* normalizedChunks(name: SdeJsonlName, chunks: AsyncIterable<Uint8Array>) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const keys = new Set<unknown>();
  let pending = '';
  for await (const chunk of chunks) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split('\n');
    pending = lines.pop()!;
    if (pending.length > MAX_LINE_LENGTH) throw new Error('SDE row too large');
    if (lines.length) yield lines.map(line => normalizeLine(name, line, keys)).join('');
  }
  pending += decoder.decode();
  if (pending) yield normalizeLine(name, pending, keys);
  if (!keys.size) throw new IncompleteSdeTransfer('Empty SDE table');
}

// Wrap only the network source. Normalization failures and local file errors
// must remain visible as operator issues, even when the pipeline aborts.
async function* tableBytes(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  try {
    yield* Readable.fromWeb(body as unknown as NodeReadableStream<Uint8Array>, { signal });
  } catch (cause) {
    throw new IncompleteSdeTransfer('SDE table stream interrupted', { cause });
  }
}

async function downloadTable(manifest: SdeManifest, name: SdeJsonlName, path: string, signal: AbortSignal) {
  const table = manifest.tables[name];
  const response = await fetchWithTimeout(table.url, {
    cache: 'no-store', headers: { 'User-Agent': OUTBOUND_USER_AGENT }, signal,
  }, SDE_HTTP_TABLES_TIMEOUT_MS).catch(cause => {
    throw new IncompleteSdeTransfer('SDE table request failed', { cause });
  });
  try {
    validateResponse(response, table);
    if (!response.body) throw new IncompleteSdeTransfer('Missing SDE table body');
    await pipeline(
      tableBytes(response.body, signal),
      (chunks: AsyncIterable<Uint8Array>) => normalizedChunks(name, chunks),
      createWriteStream(path, { flags: 'wx' }),
      { signal },
    );
  } catch (error) {
    if (!response.bodyUsed) await response.body?.cancel().catch(() => undefined);
    throw error;
  }
}

/** Use one deadline for the whole attempt, including response bodies. The
 * caller can safely discard its temporary directory once all workers stop. */
export async function downloadHttpTables(manifest: SdeManifest, paths: SdeJsonlPaths): Promise<void> {
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(SDE_HTTP_TABLES_TIMEOUT_MS)]);
  const queue = SDE_JSONL_NAMES.values();
  async function worker() {
    for (const name of queue) {
      if (signal.aborted) return;
      try {
        await downloadTable(manifest, name, paths[name], signal);
      } catch (cause) {
        stop.abort(cause instanceof ExpiredSdeRelease ? cause : new Error(
          `SDE ${manifest.release} ${name}: ${errorMessage(cause)}`,
          { cause },
        ));
        return;
      }
    }
  }
  await Promise.all(Array.from({ length: DOWNLOAD_CONCURRENCY }, worker));
  signal.throwIfAborted();
}
