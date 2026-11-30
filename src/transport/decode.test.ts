import { expect, test, vi } from 'vitest';
import { z } from 'zod';
import { problemBodySchema } from '@/lib/problem';
import { decodeEndpointResponse, networkFailure } from './decode';
import {
  defineEndpoint,
  emptyBody,
  jsonBody,
  problem,
  textBody,
} from './endpoint';

const echoSchema = z.object({ value: z.string() });

const problemResponseBody = (code = 'invalid_body', status = 400) =>
  problemBodySchema.parse({
    type: 'https://lgi.tools/problems/validation',
    title: 'Invalid request',
    status,
    code,
    correlationId: 'correlation-id',
  });

const endpoint = defineEndpoint({
  method: 'POST',
  path: '/api/test/decode',
  request: echoSchema,
  responses: {
    200: jsonBody(echoSchema),
    204: emptyBody(),
    400: problem('invalid_body'),
    409: problem(),
    503: textBody(),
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

test('decodeEndpointResponse returns the raw JSON body through the declared success arm', async () => {
  await expect(
    decodeEndpointResponse(endpoint, Response.json({ value: 'ok', extra: 1 })),
  ).resolves.toEqual({ ok: true, status: 200, data: { value: 'ok', extra: 1 } });
});

test('decodeEndpointResponse returns a problem through its API arm only when its code and status match the declaration', async () => {
  await expect(
    decodeEndpointResponse(endpoint, Response.json(problemResponseBody(), { status: 400 })),
  ).resolves.toMatchObject({
    ok: false,
    kind: 'api',
    status: 400,
    error: { code: 'invalid_body' },
  });
  await expect(
    decodeEndpointResponse(
      endpoint,
      Response.json(problemResponseBody('other_code'), { status: 400 }),
    ),
  ).resolves.toEqual({
    ok: false,
    kind: 'protocol',
    status: 400,
    detail: 'Endpoint returned an undeclared problem code',
  });
  await expect(
    decodeEndpointResponse(
      endpoint,
      Response.json(problemResponseBody('anything_at_all', 409), { status: 409 }),
    ),
  ).resolves.toMatchObject({ ok: false, kind: 'api', status: 409 });
  await expect(
    decodeEndpointResponse(
      endpoint,
      Response.json(problemResponseBody('invalid_body', 409), { status: 400 }),
    ),
  ).resolves.toEqual({
    ok: false,
    kind: 'protocol',
    status: 400,
    detail: 'Endpoint returned an invalid problem body',
  });
});

test('decodeEndpointResponse returns the text body for a declared text codec', async () => {
  await expect(
    decodeEndpointResponse(endpoint, new Response('service down', { status: 503 })),
  ).resolves.toMatchObject({ ok: false, kind: 'api', status: 503, error: 'service down' });
});

test('decodeEndpointResponse rejects an undeclared status as protocol drift', async () => {
  await expect(
    decodeEndpointResponse(endpoint, Response.json({ value: 'ok' }, { status: 201 })),
  ).resolves.toEqual({
    ok: false,
    kind: 'protocol',
    status: 201,
    detail: 'Endpoint returned an undeclared status',
  });
});

test('decodeEndpointResponse rejects invalid JSON as protocol drift', async () => {
  await expect(
    decodeEndpointResponse(endpoint, new Response('not json', { status: 200 })),
  ).resolves.toEqual({
    ok: false,
    kind: 'protocol',
    status: 200,
    detail: 'Endpoint returned invalid JSON',
  });
});

test('decodeEndpointResponse rejects a success body that fails its schema', async () => {
  await expect(
    decodeEndpointResponse(endpoint, Response.json({ value: 123 })),
  ).resolves.toEqual({
    ok: false,
    kind: 'protocol',
    status: 200,
    detail: 'Endpoint response failed its schema',
  });
});

test('decodeEndpointResponse returns undefined data for a well-formed empty response and rejects a body on an empty-codec status', async () => {
  await expect(
    decodeEndpointResponse(endpoint, new Response(null, { status: 204 })),
  ).resolves.toEqual({ ok: true, status: 204, data: undefined });
  await expect(
    decodeEndpointResponse(emptyWireEndpoint, new Response('unexpected', { status: 200 })),
  ).resolves.toEqual({
    ok: false,
    kind: 'protocol',
    status: 200,
    detail: 'Endpoint returned a body for an empty response',
  });
});

test('decodeEndpointResponse returns a network arm when a body stream fails mid-read', async () => {
  const response = Response.json({ value: 'ok' });
  vi.spyOn(response, 'json').mockRejectedValue(new TypeError('stream failed'));

  await expect(decodeEndpointResponse(endpoint, response)).resolves.toMatchObject({
    ok: false,
    kind: 'network',
    aborted: false,
  });
});

test('networkFailure flags abort and timeout errors as aborted and preserves the original cause', () => {
  const aborted = new DOMException('aborted', 'AbortError');
  const timedOut = new DOMException('signal timed out', 'TimeoutError');
  const failed = new TypeError('Failed to fetch');

  expect(networkFailure(aborted)).toEqual({
    ok: false,
    kind: 'network',
    aborted: true,
    cause: aborted,
  });
  expect(networkFailure(timedOut)).toEqual({
    ok: false,
    kind: 'network',
    aborted: true,
    cause: timedOut,
  });
  expect(networkFailure(failed)).toEqual({
    ok: false,
    kind: 'network',
    aborted: false,
    cause: failed,
  });
  expect(networkFailure({ name: 42 })).toMatchObject({ aborted: false });
  expect(networkFailure('boom')).toMatchObject({ aborted: false });
  expect(networkFailure(null)).toMatchObject({ aborted: false });
});
