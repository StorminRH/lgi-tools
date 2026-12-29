import { expect, test } from 'vitest';
import { localHttpsRoute, localRedirect } from './local-https-route.mjs';

const host = 'localhost:3443';
const origin = 'https://localhost:3443';
const sync = '/_local/convex/api/1.51.2/sync';

test('Next receives the original host and session, with forwarding left to the TLS listener', () => {
  const req = {
    url: '/?character=123',
    headers: { host, cookie: 'session=local', 'x-forwarded-proto': 'http', 'x-forwarded-host': 'other' },
  };
  expect(localHttpsRoute(req, false)).toBe('next');
  expect(req.headers).toEqual({ host, cookie: 'session=local' });
  expect(localHttpsRoute({ url: '/', headers: { host: 'other' } }, true)).toBeNull();
});

test('the local Convex socket gets its sync path without Next session cookies', () => {
  const req = { url: sync, headers: { host, origin, cookie: 'session=local' } };
  expect(localHttpsRoute(req, true)).toBe('convex');
  expect(req.url).toBe('/api/1.51.2/sync');
  expect(req.headers).toEqual({ host, origin });
});

test('the sync route requires a local browser origin and the development listener', () => {
  expect(localHttpsRoute({ url: sync, headers: { host, origin } }, false)).toBeNull();
  expect(localHttpsRoute({ url: sync, headers: { host } }, true)).toBeNull();
  expect(localHttpsRoute({ url: sync, headers: { host, origin: 'https://lgi.tools' } }, true)).toBeNull();
});

test('form redirects stay on the listener without changing HTTP callbacks or external destinations', () => {
  const path = '/settings/characters?error=not_linked';
  expect(localRedirect('https://localhost:3000' + path)).toBe(origin + path);
  for (const url of ['http://localhost:3000/', 'https://login.eveonline.com/', '/']) {
    expect(localRedirect(url)).toBe(url);
  }
});
