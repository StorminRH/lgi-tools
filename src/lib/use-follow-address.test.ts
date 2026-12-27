import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
vi.mock('react', () => rt.react);

import { useFollowAddress } from './use-follow-address';

const change = vi.fn();
const follow = vi.fn<(fromHistory: boolean) => (() => void) | null>();
const history = new EventTarget();
const page = {
  event: undefined as object | undefined,
  location: { href: '/sites' },
  scrollY: 0,
  scrollTo: vi.fn(),
  addEventListener: history.addEventListener.bind(history),
  removeEventListener: history.removeEventListener.bind(history),
};

/** Renders at `address`, as part of handling `event`. */
function at(address: string, event?: object) {
  page.event = event;
  page.location.href = address;
  rt.render(useFollowAddress, address, follow);
  page.event = undefined;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', page);
  follow.mockReset().mockReturnValue(change);
  at('/sites');
  follow.mockClear();
  change.mockClear();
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
  expect(change).toHaveBeenCalledOnce();
  expect(page.scrollTo).not.toHaveBeenCalled();
});

test('Back waits until the browser is done with it, and undoes the scroll it restored under the closing view', () => {
  page.scrollY = 40;
  at('/sites/21', { type: 'popstate' });
  expect(change).not.toHaveBeenCalled();
  page.scrollY = 640;
  vi.runAllTimers();
  expect(page.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 40, behavior: 'instant' });
  expect(follow).toHaveBeenCalledExactlyOnceWith(true);
  expect(change).toHaveBeenCalledOnce();
});

test('Back that React only gets to once the browser is done is still Back, and the link after it is not', () => {
  page.location.href = '/sites/21';
  history.dispatchEvent(new Event('popstate'));
  at('/sites/21');
  expect(follow).toHaveBeenLastCalledWith(true);
  expect(change).toHaveBeenCalledOnce();
  expect(page.scrollTo).not.toHaveBeenCalled();
  at('/sites');
  at('/sites/21');
  expect(follow.mock.calls).toEqual([[true], [false], [false]]);
});

test('Back to a view that already fits keeps the scroll the browser restores', () => {
  follow.mockReturnValue(null);
  // Another page hid this one, and Back shows it again at the address it had.
  rt.hide();
  at('/sites', { type: 'popstate' });
  page.scrollY = 2200;
  vi.runAllTimers();
  expect(follow).toHaveBeenCalledExactlyOnceWith(true);
  expect(page.scrollTo).not.toHaveBeenCalled();
});

test('Back and Forward in quick succession follow only the address they end on', () => {
  at('/sites/21', { type: 'popstate' });
  at('/sites', { type: 'popstate' });
  vi.runAllTimers();
  expect(change).toHaveBeenCalledOnce();
});

test('a swipe the browser animated itself is followed at once', () => {
  at('/sites/21', { type: 'popstate', hasUAVisualTransition: true });
  expect(follow).toHaveBeenCalledExactlyOnceWith(true);
  vi.runAllTimers();
  expect(change).toHaveBeenCalledOnce();
  expect(page.scrollTo).not.toHaveBeenCalled();
});
