import { readdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OUTBOUND_USER_AGENT } from '@/config/user-agent';
import { getSdeManifest, parseSdeManifest, SdeUnavailable } from './http-manifest';
import { SDE_JSONL_NAMES } from './sde-tables';
import { downloadSdeJsonl, parseSdeBuildNumber } from './source';

const release = '20261217T111834Z';
function manifest(id = release, buildNumber = 3857798) {
  const tables = Object.fromEntries(SDE_JSONL_NAMES.map(name => [name, {
    version: name + '-v1',
    jsonl: { url: `https://sde.evetech.net/tranquility/${id}/${name}.jsonl` },
  }]));
  return { release: id, buildNumber, tables };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('reads a fresh manifest for all 19 release-specific tables', async () => {
  const fetch = vi.fn(async () => Response.json(manifest()));
  vi.stubGlobal('fetch', fetch);
  const result = await getSdeManifest();
  expect(fetch).toHaveBeenCalledWith('https://sde.evetech.net/tranquility/latest/', expect.objectContaining({
    headers: { 'User-Agent': OUTBOUND_USER_AGENT }, cache: 'no-store',
  }));
  expect(result.build).toBe('3857798');
  expect(Object.keys(result.tables)).toHaveLength(19);
});

it('identifies required table names and versions independently of order, build and unrelated changes', () => {
  const a = parseSdeManifest(manifest());
  const b = manifest('20261218T111834Z', 3857800);
  b.tables = Object.fromEntries(Object.entries(b.tables).reverse());
  b.tables.other = { ...b.tables.types!, version: 'other' };
  expect(parseSdeManifest(b).fingerprint).toBe(a.fingerprint);
  for (const name of SDE_JSONL_NAMES) {
    const changed = manifest();
    changed.tables[name]!.version += '-new';
    expect(parseSdeManifest(changed).fingerprint).not.toBe(a.fingerprint);
  }
});

it('rejects incomplete, mixed-release and untrusted download locations before fetching any data', () => {
  const input = manifest();
  for (const url of ['https://example.org/types.jsonl', manifest('20261218T111834Z').tables.types!.jsonl.url]) {
    input.tables.types!.jsonl.url = url;
    expect(() => parseSdeManifest(input)).toThrow('types');
  }
  delete input.tables.types;
  expect(() => parseSdeManifest(input)).toThrow('types');
});

it('distinguishes an outage from invalid data', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({})));
  await expect(getSdeManifest()).rejects.toBeInstanceOf(SdeUnavailable);
  await expect(getSdeManifest()).rejects.not.toBeInstanceOf(SdeUnavailable);
});

it('isolates concurrent attempts for the same release and removes a failed workspace', async () => {
  const input = parseSdeManifest(manifest('20251201T000000Z'));
  const download = await import('./http-download');
  const mock = vi.spyOn(download, 'downloadHttpTables').mockImplementation(async (_, paths) => {
    await writeFile(paths.types, 'row');
  });
  const [a, b] = await Promise.all([downloadSdeJsonl(input), downloadSdeJsonl(input)]);
  try {
    expect(a.paths.types).not.toBe(b.paths.types);
    mock.mockRejectedValueOnce(new Error('partial'));
    await expect(downloadSdeJsonl(input)).rejects.toThrow('partial');
    const failed = mock.mock.calls[2]![1];
    await expect(readdir(dirname(failed.types))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readdir(a.directory)).toContain('types.jsonl');
  } finally {
    await Promise.all([a, b].map(({ directory }) => rm(directory, { recursive: true, force: true })));
  }
});

it('keeps the controlled ZIP recovery request bounded and cleans up mid-body failures', async () => {
  const failure = new Error('connection reset mid-body');
  const stream = new ReadableStream<Uint8Array>({ start: controller => controller.error(failure) });
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(stream));
  const zipDirs = async () => (await readdir(tmpdir())).filter(name => name.startsWith('lgi-sde-zip-'));
  const before = await zipDirs();
  await expect(downloadSdeJsonl(null)).rejects.toThrow('connection reset');
  expect(await zipDirs()).toEqual(before);
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('latest-jsonl.zip'), expect.objectContaining({
    headers: { 'User-Agent': OUTBOUND_USER_AGENT }, signal: expect.any(AbortSignal),
  }));
});

describe('parseSdeBuildNumber', () => {
  it('extracts the build number from the sde record', () => {
    expect(parseSdeBuildNumber('{"_key": "sde", "buildNumber": 3374020}')).toBe(
      '3374020',
    );
  });

  it('finds the sde record among other lines', () => {
    const body =
      '{"_key": "other", "buildNumber": 1}\n{"_key": "sde", "buildNumber": 42}\n';
    expect(parseSdeBuildNumber(body)).toBe('42');
  });

  it('returns null for empty, malformed, or missing records', () => {
    expect(parseSdeBuildNumber('')).toBeNull();
    expect(parseSdeBuildNumber('not json')).toBeNull();
    expect(parseSdeBuildNumber('{"_key": "sde"}')).toBeNull();
    expect(parseSdeBuildNumber('{"_key": "other", "buildNumber": 5}')).toBeNull();
  });
});
