import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OUTBOUND_USER_AGENT } from '@/config/user-agent';
import { SDE_HTTP_TABLES_TIMEOUT_MS } from '@/lib/fetch-with-timeout';
import { pairs } from './__fixtures__/http-rows';
import { downloadHttpTables, ExpiredSdeRelease } from './http-download';
import { parseSdeManifest } from './http-manifest';
import { classifySdeFailure } from './sde-failure';
import { SDE_JSONL_NAMES, type SdeJsonlName, type SdeJsonlPaths } from './sde-tables';

const release = '20261217T111834Z';
const manifest = parseSdeManifest({
  release,
  buildNumber: 3857798,
  tables: Object.fromEntries(SDE_JSONL_NAMES.map(name => [name, {
    version: `v-${name}`,
    jsonl: { url: `https://sde.evetech.net/tranquility/${release}/${name}.jsonl` },
  }])),
});

let directory: string;
let paths: SdeJsonlPaths;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'sde-http-test-'));
  paths = Object.fromEntries(SDE_JSONL_NAMES.map(name => [name, join(directory, name)])) as SdeJsonlPaths;
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});

function fixture(name: SdeJsonlName) {
  const [key, id, fields] = pairs[name];
  return JSON.stringify({ [key]: id, ...fields });
}

function blobResponse(name: SdeJsonlName, url?: string): Response {
  const version = manifest.tables[name].version;
  const response = new Response(fixture(name) + '\n', {
    headers: { 'Content-Encoding': 'gzip', ETag: `"${version}"` },
  });
  Object.defineProperty(response, 'url', { value: url ?? `https://sde.evetech.net/blobs/${version}.jsonl` });
  return response;
}

function mockTables(override?: () => Response) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const name = SDE_JSONL_NAMES.find(table => manifest.tables[table].url === String(input));
    if (!name) throw new Error('Unpinned table URL');
    return name === 'categories' && override ? override() : blobResponse(name);
  });
}

it('streams four tables at a time from one release and emits the ZIP reader representation', async () => {
  const requests = mockTables();
  const pending = downloadHttpTables(manifest, paths);
  expect(requests).toHaveBeenCalledTimes(4);
  await pending;
  expect(requests).toHaveBeenCalledTimes(SDE_JSONL_NAMES.length);
  for (const [, init] of requests.mock.calls) {
    expect(init?.cache).toBe('no-store');
    expect(new Headers(init?.headers).get('User-Agent')).toBe(OUTBOUND_USER_AGENT);
  }
  for (const name of SDE_JSONL_NAMES) {
    const [, id, fields, zip = fields] = pairs[name];
    expect(JSON.parse(await readFile(paths[name], 'utf8'))).toEqual({ _key: id, ...zip });
  }
});

it('preserves a split multibyte character, CRLF and a final line without a newline', async () => {
  const category = { categoryID: 1, name: { en: 'Étoile' }, published: true };
  const bytes = new TextEncoder().encode(fixture('categories') + '\r\n' + JSON.stringify(category));
  const split = bytes.indexOf(0xc3) + 1;
  mockTables(() => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
      controller.close();
    },
  })));
  await downloadHttpTables(manifest, paths);
  expect((await readFile(paths.categories, 'utf8')).trim().split('\n').map(line => JSON.parse(line))).toEqual([
    { _key: 0, name: { en: '#System' }, published: false },
    { _key: 1, name: category.name, published: true },
  ]);
});

it('accepts a different HTTPS path with the expected table ETag', async () => {
  mockTables(() => blobResponse('categories', 'https://sde.evetech.net/cdn/data?revision=2'));
  await downloadHttpTables(manifest, paths);
});

it.each([404, 410])('signals an expired release on HTTP %i', async status => {
  mockTables(() => new Response(null, { status }));
  await expect(downloadHttpTables(manifest, paths)).rejects.toBeInstanceOf(ExpiredSdeRelease);
});

it.each([
  ['missing field', () => new Response('{"categoryID":1}')],
] as const)('requires inspection of %s', async (_, makeResponse) => {
  mockTables(makeResponse);
  const download = downloadHttpTables(manifest, paths);
  await expect(download).rejects.toThrow(`SDE ${release} categories:`);
  await expect(download.catch(classifySdeFailure)).resolves.toMatchObject({ retryable: false });
});

it.each([
  ['cross-origin redirect', () => blobResponse('categories', 'https://example.org/blob')],
  ['insecure redirect', () => blobResponse('categories', 'http://sde.evetech.net/blob')],
  ['unversioned redirect', () => {
    const response = blobResponse('categories');
    response.headers.delete('ETag');
    return response;
  }],
  ['wrong blob', () => blobResponse('groups')],
  ['different version', () => new Response(fixture('categories'), { headers: { ETag: '"old"' } })],
  ['invalid UTF-8', () => new Response(Uint8Array.of(0xc3))],
  ['access denied', () => new Response(null, { status: 403 })],
  ['duplicate key', () => new Response([fixture('categories'), fixture('categories')].join('\n'))],
  ['partial response', () => new Response(fixture('categories'), { status: 206 })],
  ['service outage', () => new Response(null, { status: 503 })],
  ['missing body', () => new Response(null)],
  ['empty table', () => new Response('')],
  ['rate limit', () => new Response(null, { status: 429 })],
  ['network outage', () => { throw new TypeError('fetch failed'); }],
  ['truncated row', () => new Response(fixture('categories') + '\n{')],
  ['broken stream', () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(fixture('categories'))); },
    pull(controller) { controller.error(new Error('connection lost')); },
  }))],
] as const)('rejects %s with release and table context', async (_, makeResponse) => {
  mockTables(makeResponse);
  const download = downloadHttpTables(manifest, paths);
  await expect(download).rejects.toThrow(`SDE ${release} categories:`);
  await expect(download.catch(classifySdeFailure)).resolves.toMatchObject({ retryable: true });
});

it('cancels outstanding bodies and stops dequeuing tables when a release expires', async () => {
  const cancel = vi.fn();
  const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async input =>
    input === manifest.tables.types.url ? new Response(null, { status: 404 })
      : new Response(new ReadableStream({ cancel })),
  );
  await expect(downloadHttpTables(manifest, paths)).rejects.toBeInstanceOf(ExpiredSdeRelease);
  expect(cancel).toHaveBeenCalledTimes(3);
  expect(requests).toHaveBeenCalledTimes(4);
});

it('enforces the transfer deadline even if headers arrive and every body stalls', async () => {
  const deadline = new AbortController();
  const timer = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  const cancel = vi.fn();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new ReadableStream({ cancel })));
  const pending = downloadHttpTables(manifest, paths);
  await new Promise(resolve => setImmediate(resolve));
  deadline.abort(new Error('deadline elapsed'));
  await expect(pending).rejects.toThrow('deadline elapsed');
  expect(timer).toHaveBeenCalledWith(SDE_HTTP_TABLES_TIMEOUT_MS);
  expect(cancel).toHaveBeenCalledTimes(4);
});
