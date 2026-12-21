import { afterEach, expect, expectTypeOf, test, vi } from 'vitest';
import { z } from 'zod';
import { problemBodySchema } from '@/lib/problem';
import { apiFetch, type EndpointCallArgs, type EndpointCallInit } from './api-client';
import {
  defineEndpoint,
  emptyBody,
  jsonBody,
  problem,
  type OutcomeOf,
  type QueryInputOf,
} from './endpoint';

const echoSchema = z.object({ value: z.string() });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const typedEndpoint = defineEndpoint({
  method: 'POST',
  path: '/api/test/typed',
  request: echoSchema,
  responses: {
    200: jsonBody(echoSchema),
    204: emptyBody(),
    400: problem('invalid_body'),
  },
});

const requestlessEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/test/requestless',
  request: null,
  responses: {
    200: jsonBody(echoSchema),
  },
});

const emptyWireEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/test/empty-wire',
  request: null,
  responses: {
    200: emptyBody(),
  },
});

const detailEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/test/things/[id]',
  request: null,
  params: z.object({ id: z.string() }),
  responses: {
    200: jsonBody(echoSchema),
  },
});

const filteredEndpoint = defineEndpoint({
  method: 'GET',
  path: '/api/test/things',
  request: null,
  query: z.object({ kind: z.enum(['a', 'b']).optional() }),
  responses: {
    200: jsonBody(echoSchema),
  },
});

const problemResponseBody = (code = 'invalid_body', status = 400) =>
  problemBodySchema.parse({
    type: 'https://lgi.tools/problems/validation',
    title: 'Invalid request',
    status,
    code,
    correlationId: 'correlation-id',
  });

test('apiFetch builds the request from the endpoint contract: JSON body, call options, path params and query', async () => {
  const fetchMock = vi.fn().mockImplementation(async () => Response.json({ value: 'ok' }));
  vi.stubGlobal('fetch', fetchMock);
  const controller = new AbortController();

  await apiFetch(typedEndpoint, { body: { value: 'hi' } });
  await apiFetch(requestlessEndpoint);
  await apiFetch(typedEndpoint, {
    body: { value: 'hi' },
    cache: 'no-store',
    keepalive: true,
    signal: controller.signal,
  });
  await apiFetch(detailEndpoint, { params: { id: '42' } });
  await apiFetch(filteredEndpoint, { query: { kind: 'b' } });

  expect(fetchMock.mock.calls).toEqual([
    [
      '/api/test/typed',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: 'hi' }),
      },
    ],
    ['/api/test/requestless', { method: 'GET' }],
    [
      '/api/test/typed',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: 'hi' }),
        cache: 'no-store',
        keepalive: true,
        signal: controller.signal,
      },
    ],
    ['/api/test/things/42', { method: 'GET' }],
    ['/api/test/things?kind=b', { method: 'GET' }],
  ]);
});

test('apiFetch returns raw JSON and declared problems through their exact narrowed arms', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ value: 'ok', extra: 1 }))
      .mockResolvedValueOnce(Response.json(problemResponseBody(), { status: 400 })),
  );

  const success = await apiFetch(typedEndpoint, { body: { value: 'request' } });
  expect(success).toEqual({
    ok: true,
    status: 200,
    data: { value: 'ok', extra: 1 },
  });
  if (success.ok && success.status === 200) {
    expectTypeOf(success.data).toEqualTypeOf<{ value: string }>();
  }

  const refused = await apiFetch(typedEndpoint, { body: { value: 'request' } });
  expect(refused).toMatchObject({
    ok: false,
    kind: 'api',
    status: 400,
    error: { code: 'invalid_body' },
  });
  if (!refused.ok && refused.kind === 'api' && refused.status === 400) {
    expectTypeOf(refused.error.code).toEqualTypeOf<'invalid_body'>();
  }
});

test('apiFetch rejects undeclared problem extension members as protocol drift', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json({ ...problemResponseBody(), stack: 'private stack' }, { status: 400 }),
    ),
  );

  await expect(
    apiFetch(typedEndpoint, { body: { value: 'request' } }),
  ).resolves.toMatchObject({
    ok: false,
    kind: 'protocol',
    status: 400,
  });
});

test('apiFetch returns explicit network and abort arms instead of throwing, including a failed body stream', async () => {
  const brokenBody = new Response('body', { status: 200 });
  vi.spyOn(brokenBody, 'text').mockRejectedValue(new TypeError('stream failed'));
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new DOMException('aborted', 'AbortError'))
      .mockResolvedValueOnce(brokenBody),
  );

  await expect(apiFetch(requestlessEndpoint)).resolves.toMatchObject({
    ok: false,
    kind: 'network',
    aborted: false,
  });
  await expect(apiFetch(requestlessEndpoint)).resolves.toMatchObject({
    ok: false,
    kind: 'network',
    aborted: true,
  });
  await expect(apiFetch(emptyWireEndpoint)).resolves.toMatchObject({
    ok: false,
    kind: 'network',
    aborted: false,
  });
});

test('apiFetch requires and rejects call arguments from the endpoint contract', () => {
  expectTypeOf<[]>().not.toExtend<EndpointCallArgs<typeof typedEndpoint>>();
  expectTypeOf<{ body: { value: 'no' } }>().not.toExtend<
    EndpointCallInit<typeof requestlessEndpoint>
  >();
  expectTypeOf<{ body: { value: 42 } }>().not.toExtend<
    EndpointCallInit<typeof typedEndpoint>
  >();
  expectTypeOf<[]>().not.toExtend<EndpointCallArgs<typeof detailEndpoint>>();
  expectTypeOf<{ params: { slug: '1' } }>().not.toExtend<
    EndpointCallInit<typeof detailEndpoint>
  >();
  expectTypeOf<
    NonNullable<QueryInputOf<typeof filteredEndpoint>['query']>
  >().not.toHaveProperty('other');
  expectTypeOf<{
    ok: false;
    kind: 'protocol';
    status: number;
    detail: string;
  }>().toExtend<OutcomeOf<typeof typedEndpoint>>();
  expectTypeOf<{
    ok: false;
    kind: 'network';
    aborted: boolean;
    cause: unknown;
  }>().toExtend<OutcomeOf<typeof typedEndpoint>>();
});
