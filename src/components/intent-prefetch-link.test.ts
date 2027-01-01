import { expect, it, vi } from 'vitest';
import { IntentPrefetchLink } from './intent-prefetch-link';

const state = vi.hoisted(() => ({ intent: false }));
vi.mock('react', () => ({
  useState: () => [state.intent, (value: boolean) => { state.intent = value; }],
}));
vi.mock('next/link', () => ({ default: 'a' }));

it.each(['onMouseEnter', 'onFocus', 'onTouchStart'] as const)('warms the route on %s and forwards the event', (name) => {
  state.intent = false;
  const handler = vi.fn();
  const link = () => IntentPrefetchLink({ href: '/industry', [name]: handler });
  const event = { type: name };
  expect(link().props.prefetch).toBe(false);
  link().props[name](event);
  expect(handler).toHaveBeenCalledExactlyOnceWith(event);
  expect(link().props.prefetch).toBe(true);
});

it('allows related pages to prefetch just their shell', () => {
  state.intent = false;
  const link = IntentPrefetchLink({ href: '/industry/33154', prefetchShell: true });
  expect(link.props.prefetch).toBeNull();
  expect(link.props.prefetchShell).toBeUndefined();
});
