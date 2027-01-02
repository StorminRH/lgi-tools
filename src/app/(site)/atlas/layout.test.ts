import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { convexAuthStore, useConvexAuthState } from '@/data/convex/convex-auth-store';
import { ConvexClientProvider } from '@/platform/auth/components/ConvexClientProvider';
import AtlasLayout from './layout';

const client = vi.hoisted(() => ({ convexClient: null as object | null }));
vi.mock('@/data/convex/client', () => client);

afterEach(() => {
  client.convexClient = null;
  convexAuthStore.set(convexAuthStore.serverValue);
});

function AtlasConsumer() {
  const auth = useConvexAuthState();
  return auth.isLoading ? 'Waiting for Atlas' : 'Ready';
}

it('wraps the route in the Convex provider and hydrates with auth pending even after a previous map', () => {
  client.convexClient = {};
  convexAuthStore.set({ isLoading: false, isAuthenticated: true, isRefreshing: false });
  const layout = AtlasLayout({ children: createElement(AtlasConsumer) });
  const [, provider] = layout.props.children as ReactElement[];
  expect(provider?.type).toBe(ConvexClientProvider);
  expect(renderToStaticMarkup(layout)).toBe('Waiting for Atlas');
});

it('still renders the Atlas landing page when Convex is unconfigured', () => {
  expect(renderToStaticMarkup(AtlasLayout({ children: 'Atlas' }))).toBe('Atlas');
});
