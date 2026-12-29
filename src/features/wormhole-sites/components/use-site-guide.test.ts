import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { siteDetail } from '../__tests__/site-fixtures';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
const page = vi.hoisted(() => ({ escape: null as (() => void) | null }));
vi.mock('react', () => ({
  ...rt.react,
  addTransitionType: () => {},
  startTransition: (update: () => void) => update(),
}));
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => window.location.pathname, useRouter: () => router }));
vi.mock('@/components/ui/popup-open', () => ({
  useEscapeDismiss: (close: () => void, { enabled }: { enabled: boolean }) => { page.escape = enabled ? close : null; },
}));

import { SiteRowReturn } from './SiteRowReturn';
import { useSiteGuide } from './use-site-guide';

const LIST = 'Wormhole Sites | LGI.tools';
const solar = siteDetail({ id: 21, name: 'Solar Cell', wormholeClass: 'C3' });
const sites = [solar, siteDetail({ id: 51 })];
const link = { focus: vi.fn() };
const scrollTo = vi.fn();

/** A tab's session history, where each entry holds an address and its state. */
function fakeHistory() {
  const entries = [{ pathname: '/sites', state: null as Record<string, unknown> | null }];
  let at = 0;
  const entry = () => entries[at]!;
  return {
    get location() { return { pathname: entry().pathname }; },
    history: {
      get state() { return entry().state; },
      pushState(state: Record<string, unknown> | null, _unused: string, pathname: string) {
        entries.splice(++at, Infinity, { pathname, state });
      },
      replaceState(state: Record<string, unknown> | null, _unused: string, pathname = entry().pathname) {
        entries[at] = { pathname, state };
      },
      back() { at -= 1; },
      forward() { at += 1; },
    },
    scrollY: 640,
    scrollTo,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

/** Renders until the effects' own state updates have shown. */
function show() {
  rt.render(useSiteGuide, sites);
  return rt.render(useSiteGuide, sites);
}

beforeEach(() => {
  vi.stubGlobal('window', fakeHistory());
  vi.stubGlobal('document', { title: LIST, querySelector: (selector: string) => selector === '[data-guide-link="21"]' ? link : null });
});

afterEach(() => {
  rt.unmount();
  vi.unstubAllGlobals();
});

test('a standalone guide recovers a marked row when the original table is gone', () => {
  const location = { pathname: '/sites/51', search: '?sort=name', hash: '', replace: vi.fn() };
  const tab = Object.assign(new EventTarget(), { location, history: { state: null } });
  vi.stubGlobal('window', tab);
  let retained = true;
  let open = true;
  vi.stubGlobal('document', {
    querySelector: (selector: string) => {
      if (!retained) return null;
      return selector === '[data-site-finder]' ? { hidden: true } : { hasAttribute: () => open };
    },
  });
  rt.render(SiteRowReturn);
  const restore = vi.fn();
  tab.addEventListener('popstate', restore);
  function back(id: number) {
    location.pathname = '/sites/' + id;
    tab.dispatchEvent(Object.assign(new Event('popstate'), { state: { lgiOpenEntry: id } }));
  }
  back(21);
  expect(restore).toHaveBeenCalledOnce();
  expect(location.replace).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
  open = false;
  back(21);
  expect(router.replace).toHaveBeenCalledWith('/sites?sort=name#lgi-sites-row-21', { scroll: false });
  retained = false;
  back(21);
  expect(restore).toHaveBeenCalledOnce();
  expect(location.replace).toHaveBeenCalledWith('/sites?sort=name#lgi-sites-row-21');
  back(51);
  expect(restore).toHaveBeenCalledOnce();
  expect(location.replace).toHaveBeenCalledWith('/sites?sort=name#lgi-sites-row-51');
});

test('a guide shown after Back already reached the marked row still returns to the list', () => {
  const location = { pathname: '/sites/21', search: '', hash: '', replace: vi.fn() };
  const history = { state: { lgiOpenEntry: 21 } };
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location, history }));
  let finder: object | null = null;
  vi.stubGlobal('document', { querySelector: (selector: string) => (selector === '[data-site-finder]' ? finder : null) });

  // A new document has no list to go back to.
  rt.render(SiteRowReturn);
  expect(location.replace).toHaveBeenCalledWith('/sites#lgi-sites-row-21');
  expect(router.replace).not.toHaveBeenCalled();

  // A list still on hand keeps its filters, so the document must survive.
  rt.unmount();
  location.replace.mockClear();
  finder = { hidden: true };
  rt.render(SiteRowReturn);
  expect(router.replace).toHaveBeenCalledWith('/sites#lgi-sites-row-21', { scroll: false });
  expect(location.replace).not.toHaveBeenCalled();
});

test('closing a guide goes back to the list, with its title, scroll and focus', () => {
  show().open(solar);
  expect(show().guide).toBe(solar);
  expect(document.title).toBe('Solar Cell — C3 Combat | LGI.tools');
  expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });

  page.escape!();
  expect(show().guide).toBeNull();
  expect(window.location.pathname).toBe('/sites');
  expect(document.title).toBe(LIST);
  expect(scrollTo).toHaveBeenLastCalledWith({ top: 640, behavior: 'instant' });
  expect(link.focus).toHaveBeenCalledOnce();

  window.history.forward();
  expect(show().guide).toBe(solar);
});

test.each(['marked', 'refreshed'])('Back and Forward switch between a table row and its %s guide at the same path', (entry) => {
  show().open(solar);
  expect(show().guide).toBe(solar);
  window.history.back();
  expect(show().guide).toBeNull();
  window.history.replaceState({ lgiOpenEntry: 21 }, '', '/sites/21');
  expect(show().guide).toBeNull();
  window.history.forward();
  expect(show().guide).toBe(solar);
  if (entry === 'refreshed') {
    window.history.replaceState(null, '', '/sites/21');
    expect(show().guide).toBe(solar);
  }
  window.history.back();
  expect(show().guide).toBeNull();
  expect(window.history.state).toEqual({ lgiOpenEntry: 21 });
  window.history.forward();
  expect(show().guide).toBe(solar);
  expect(window.history.state).toMatchObject({ lgiSiteGuide: 21 });
  page.escape!();
  expect(show().guide).toBeNull();
  expect(window.history.state).toEqual({ lgiOpenEntry: 21 });
});

test('repairing the open guide preserves unrelated history state and leaves standalone visits unmarked', () => {
  window.history.replaceState({ other: 1 }, '', '/sites/21');
  expect(show().guide).toBeNull();
  expect(window.history.state).toEqual({ other: 1 });
  show().open(solar);
  expect(show().guide).toBe(solar);
  window.history.replaceState({ other: 2 }, '');
  expect(show().guide).toBe(solar);
  expect(window.history.state).toEqual({ other: 2, lgiSiteGuide: 21 });
});

test('repeated replacements without renders repair only the original, still visible guide entry', async () => {
  const navigation = Object.assign(new EventTarget(), { currentEntry: { key: 'guide' } });
  Object.assign(window, { navigation });
  const replace = () => {
    window.history.replaceState({ other: 1 }, '');
    navigation.dispatchEvent(Object.assign(new Event('currententrychange'), { navigationType: 'replace' }));
  };
  show().open(solar);
  expect(show().guide).toBe(solar);
  for (let i = 0; i < 2; i++) {
    replace();
    await Promise.resolve();
    expect(window.history.state).toEqual({ other: 1, lgiSiteGuide: 21 });
  }
  navigation.currentEntry.key = 'standalone';
  replace();
  await Promise.resolve();
  expect(window.history.state).toEqual({ other: 1 });
  navigation.currentEntry.key = 'guide';
  replace();
  rt.hide();
  await Promise.resolve();
  expect(window.history.state).toEqual({ other: 1 });
});

test('a link to the list closes the guide and starts the list afresh', () => {
  show().open(solar);
  show();
  window.history.pushState(null, '', '/sites');
  expect(show().guide).toBeNull();
  expect(page.escape).toBeNull();
  expect(document.title).toBe(LIST);
  expect(scrollTo).toHaveBeenCalledOnce();
  expect(link.focus).not.toHaveBeenCalled();
});

test('leaving for another page keeps that page’s title, and the guide follows the address on return', () => {
  show().open(solar);
  show();
  window.history.pushState(null, '', '/industry');
  document.title = 'Industry Planner | LGI.tools';
  rt.hide();
  expect(document.title).toBe('Industry Planner | LGI.tools');
  window.history.pushState(null, '', '/sites');
  document.title = LIST;
  expect(show().guide).toBeNull();

  rt.hide();
  window.history.back();
  window.history.back();
  expect(show().guide).toBe(solar);
});

test('a guide whose entry lost its mark to a refresh still closes', () => {
  show().open(solar);
  show();
  window.history.replaceState(null, '');
  expect(show().guide).toBe(solar);
  page.escape!();
  expect(show().guide).toBeNull();
  expect(window.location.pathname).toBe('/sites');
  expect(link.focus).toHaveBeenCalledOnce();
});
