import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
vi.mock('react', () => rt.react);

import { useFollowAddress } from './use-follow-address';

const follow = vi.fn();
const page = { event: undefined as object | undefined, scrollY: 0, scrollTo: vi.fn() };

/** Renders at `address`, as part of handling `event`. */
function at(address: string, event?: object) {
  page.event = event;
  rt.render(useFollowAddress, address, follow);
  page.event = undefined;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', page);
  at('/sites');
  follow.mockClear();
  page.scrollTo.mockClear();
});

afterEach(() => {
  rt.unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('a link is followed at once, and the same address again is not a change', () => {
  at('/sites/21');
  at('/sites/21');
  expect(follow).toHaveBeenCalledExactlyOnceWith(false);
  expect(page.scrollTo).not.toHaveBeenCalled();
});

test('Back waits until the browser is done with it, and undoes the scroll it restored under the closing view', () => {
  page.scrollY = 40;
  at('/sites/21', { type: 'popstate' });
  expect(follow).not.toHaveBeenCalled();
  page.scrollY = 640;
  vi.runAllTimers();
  expect(page.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 40, behavior: 'instant' });
  expect(follow).toHaveBeenCalledExactlyOnceWith(true);
});

test('Back and Forward in quick succession follow only the address they end on', () => {
  at('/sites/21', { type: 'popstate' });
  at('/sites', { type: 'popstate' });
  vi.runAllTimers();
  expect(follow).toHaveBeenCalledOnce();
});

test('a swipe the browser animated itself is followed at once', () => {
  at('/sites/21', { type: 'popstate', hasUAVisualTransition: true });
  expect(follow).toHaveBeenCalledExactlyOnceWith(true);
  vi.runAllTimers();
  expect(follow).toHaveBeenCalledOnce();
  expect(page.scrollTo).not.toHaveBeenCalled();
});
