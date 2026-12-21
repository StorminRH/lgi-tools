import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { settle } from '@/lib/__tests__/hook-runtime';
import { AnnouncementVisit } from './AnnouncementVisit';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
const h = vi.hoisted(() => ({ apiFetch: vi.fn(), custom: vi.fn(), dismiss: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), ...rt.react }));
vi.mock('@/platform/auth/components/AuthProvider', () => ({ useAuth: () => ({ loading: false }) }));
vi.mock('@/platform/auth/read-identity', () => ({ useReadIdentity: () => null }));
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));
vi.mock('@/components/ui/toast', () => ({ toast: h }));

beforeEach(() => vi.clearAllMocks());

function guestPage(hidden: boolean, cookie = '') {
  const page = Object.assign(new EventTarget(), { hidden, cookie });
  vi.stubGlobal('document', page);
  onTestFinished(() => {
    rt.unmount();
    vi.unstubAllGlobals();
  });
  return page;
}

function revealed(page: { hidden: boolean } & EventTarget) {
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
}

const post = (revision: number) => ({
  revision, expiresAt: Date.now() + 172_800_000, kind: 'feature',
  title: `New map ${revision}`, message: 'Try it now', audience: 'everyone',
}) as const;

test('a hidden guest tab waits, shows the shared toast, then skips the next visit through expiry', async () => {
  const page = guestPage(true);
  const live = post(7);
  h.apiFetch.mockResolvedValue({ ok: true, data: { announcement: live } });
  const render = () => rt.render(AnnouncementVisit, live);
  render();
  await settle();
  expect(h.apiFetch).not.toHaveBeenCalled();
  revealed(page);
  await settle();
  expect(h.custom).toHaveBeenCalledTimes(1);
  const html = renderToStaticMarkup(h.custom.mock.calls[0]![0]());
  expect(html).toContain('New map 7');
  expect(html).toContain('Got it');
  expect(page.cookie).toContain('lgi_announcement=7');
  expect(page.cookie).toContain(new Date(live.expiresAt).toUTCString());
  rt.unmount();
  render();
  await settle();
  expect(h.apiFetch).toHaveBeenCalledTimes(1);
});

test('a tab first seen after a newer post asks for it, though its page loaded with a post already seen', async () => {
  const page = guestPage(true, 'lgi_announcement=1');
  h.apiFetch.mockResolvedValue({ ok: true, data: { announcement: post(2) } });
  rt.render(AnnouncementVisit, post(1));
  await settle();
  revealed(page);
  await settle();
  expect(h.apiFetch).toHaveBeenCalledTimes(1);
  expect(renderToStaticMarkup(h.custom.mock.calls[0]![0]())).toContain('New map 2');
  expect(page.cookie).toContain('lgi_announcement=2');
});

test('a delayed older post neither shows nor rolls back a newer receipt from another tab', async () => {
  const page = guestPage(false);
  h.apiFetch.mockImplementation(() => {
    page.cookie = 'lgi_announcement=2';
    return Promise.resolve({ ok: true, data: { announcement: post(1) } });
  });
  rt.render(AnnouncementVisit, post(1));
  await settle();
  expect(h.apiFetch).toHaveBeenCalledTimes(1);
  expect(h.custom).not.toHaveBeenCalled();
  expect(page.cookie).toBe('lgi_announcement=2');
});

test('a refused Web Lock still shows the post through the receipt check', async () => {
  const page = guestPage(false);
  const request = vi.fn().mockRejectedValue(new Error('SecurityError: storage access denied'));
  vi.stubGlobal('navigator', { locks: { request } });
  h.apiFetch.mockResolvedValue({ ok: true, data: { announcement: post(3) } });
  rt.render(AnnouncementVisit, post(3));
  await settle();
  await settle();
  expect(request).toHaveBeenCalledTimes(1);
  expect(h.custom).toHaveBeenCalledTimes(1);
  expect(page.cookie).toContain('lgi_announcement=3');
});
