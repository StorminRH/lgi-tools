import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { z } from 'zod';
import { OUTBOUND_USER_AGENT } from '@/config/user-agent';
import { fetchWithTimeout, OUTBOUND_FETCH_TIMEOUT_MS } from '@/lib/fetch-with-timeout';
import { SdeContractError } from './sde-contract-error';
import { SDE_JSONL_NAMES, type SdeJsonlName } from './sde-tables';

// Bump when unchanged CCP input should produce different stored rows.
const IMPORT_FORMAT = 'f1';
const ROOT = 'https://sde.evetech.net/tranquility/';
const releaseSchema = z.object({
  release: z.string().regex(/^\d{8}T\d{6}Z$/),
  buildNumber: z.int().positive(),
  tables: z.record(z.string(), z.unknown()),
});
const tableSchema = z.object({
  version: z.string().trim().min(1),
  jsonl: z.object({ url: z.string() }),
});

export interface SdeManifest {
  release: string;
  build: string;
  fingerprint: string;
  tables: Record<SdeJsonlName, { version: string; url: string }>;
}

/** The importer format and required table versions identify the data. Neither release
 * timestamps nor build numbers are unique identifiers for that content. */
export function parseSdeManifest(input: unknown): SdeManifest {
  const manifest = releaseSchema.safeParse(input);
  if (!manifest.success) throw new SdeContractError('Invalid SDE release manifest');
  const { release, buildNumber, tables: entries } = manifest.data;
  const tables = {} as SdeManifest['tables'];
  const versions = [...SDE_JSONL_NAMES].sort().map(name => {
    const parsed = tableSchema.safeParse(entries[name]);
    if (!parsed.success) throw new SdeContractError(`Missing or invalid SDE table: ${name}`);
    const { version, jsonl: { url } } = parsed.data;
    if (url !== `${ROOT}${release}/${name}.jsonl`) {
      throw new SdeContractError(`Unexpected URL for SDE ${release} table ${name}`);
    }
    tables[name] = { version, url };
    return [name, version];
  });
  const fingerprint = createHash('sha256').update(JSON.stringify([IMPORT_FORMAT, versions])).digest('hex');
  return { release, build: String(buildNumber), tables, fingerprint };
}

export class SdeUnavailable extends Error {}

export async function getSdeManifest(): Promise<SdeManifest> {
  const signal = AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS);
  let body: string;
  try {
    const response = await fetchWithTimeout(ROOT + 'latest/', {
      cache: 'no-store', headers: { 'User-Agent': OUTBOUND_USER_AGENT }, signal,
    });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    body = await text(Readable.fromWeb(response.body as unknown as NodeWebReadableStream<Uint8Array>, { signal }));
  } catch (cause) {
    throw new SdeUnavailable('CCP SDE manifest unavailable', { cause });
  }
  return parseSdeManifest(JSON.parse(body));
}
