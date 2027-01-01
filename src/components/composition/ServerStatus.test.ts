import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { NavServerStatus, ServerStatus } from './ServerStatus';

const ONLINE = { state: 'online', players: 27_240, startedAt: null } as const;

test('the header prerenders a stable loading shell without player data', () => {
  const held = renderToStaticMarkup(createElement(NavServerStatus));
  expect(held).toContain('Loading server status');
  expect(held).not.toContain('27,240');
});

test('ServerStatus reads as flat header text that names the server and its count, or says the status is unknown', () => {
  const online = renderToStaticMarkup(
    createElement(ServerStatus, { status: ONLINE }, createElement('p', null, 'details')),
  );
  expect(online).toContain('aria-label="Tranquility online — 27,240 players"');
  expect(online).toContain('TQ');
  expect(online).toContain('27,240');

  const unknown = renderToStaticMarkup(createElement(ServerStatus, { status: { state: 'unknown' } }));
  expect(unknown).toContain('aria-label="Tranquility status unknown"');
  expect(unknown).toContain('unknown');
});
