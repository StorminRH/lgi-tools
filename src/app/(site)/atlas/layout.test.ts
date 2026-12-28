import { useConvex } from 'convex/react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { convexAuthStore, useConvexAuthState } from '@/data/convex/convex-auth-store';
import AtlasLayout from './layout';

const client = vi.hoisted(() => ({ convexClient: null as object | null }));
vi.mock('@/data/convex/client', () => client);

afterEach(() => {
  client.convexClient = null;
  convexAuthStore.set(convexAuthStore.serverValue);
});

function AtlasConsumer() {
  const connection = useConvex();
  const auth = useConvexAuthState();
  expect(connection).toBe(client.convexClient);
  return auth.isLoading ? 'Waiting for Atlas' : 'Ready';
}

it('provides the shared client and hydrates with auth pending even after a previous map', () => {
  client.convexClient = {};
  convexAuthStore.set({ isLoading: false, isAuthenticated: true, isRefreshing: false });
  const layout = createElement(AtlasLayout, { children: createElement(AtlasConsumer) });
  expect(renderToStaticMarkup(layout)).toBe('Waiting for Atlas');
});

it('still renders the Atlas landing page when Convex is unconfigured', () => {
  expect(renderToStaticMarkup(createElement(AtlasLayout, { children: 'Atlas' }))).toBe('Atlas');
});
