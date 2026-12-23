import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { settle } from '@/lib/__tests__/hook-runtime';
import { seenAnnouncementEndpoint } from '@/data/announcements/api-contract';
import { AnnouncementVisit } from './AnnouncementVisit';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
const h = vi.hoisted(() => ({ apiFetch: vi.fn(), custom: vi.fn(), dismiss: vi.fn(), postBeacon: vi.fn(), identity: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), ...rt.react }));
vi.mock('@/platform/auth/components/AuthProvider', () => ({ useAuth: () => ({ loading: false }) }));
vi.mock('@/platform/auth/read-identity', () => ({ useReadIdentity: h.identity }));
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));
vi.mock('@/transport/beacon', () => ({ postBeacon: h.postBeacon }));
vi.mock('@/components/ui/toast', () => ({ toast: h }));

beforeEach(() => {
  vi.clearAllMocks();
  h.identity.mockReturnValue(null);
});

function openPage(hidden: boolean, cookie = '') {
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
  const page = openPage(true);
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
  const page = openPage(true, 'lgi_announcement=1');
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
  const page = openPage(false);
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
  const page = openPage(false);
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

function memberPage() {
  vi.useFakeTimers();
  onTestFinished(() => { vi.useRealTimers(); });
  h.identity.mockReturnValue({ userId: 'pilot' });
  return openPage(false);
}

test('a member post counts as seen only after it has stayed on screen', async () => {
  memberPage();
  h.apiFetch.mockResolvedValue({ ok: true, data: { announcement: post(4) } });
  rt.render(AnnouncementVisit, post(4));
  await vi.advanceTimersByTimeAsync(100);
  expect(h.custom).toHaveBeenCalledTimes(1);
  expect(h.postBeacon).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(h.postBeacon.mock.calls).toEqual([[seenAnnouncementEndpoint, { userId: 'pilot', revision: 4 }]]);
});

test('time in a hidden tab does not count, and closing after the receipt sends no second one', async () => {
  const page = memberPage();
  h.apiFetch.mockResolvedValue({ ok: true, data: { announcement: post(4) } });
  rt.render(AnnouncementVisit, post(4));
  await vi.advanceTimersByTimeAsync(500);
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(h.postBeacon).not.toHaveBeenCalled();
  revealed(page);
  await vi.advanceTimersByTimeAsync(1_900);
  expect(h.postBeacon).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(h.postBeacon).toHaveBeenCalledTimes(1);
  h.custom.mock.calls[0]![0]().props.children.at(-1).props.onClick();
  revealed(page);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(h.postBeacon).toHaveBeenCalledTimes(1);
});

test('a member post that expires before it was up long enough is not counted as seen', async () => {
  memberPage();
  const ending = { ...post(4), expiresAt: Date.now() + 1_000 };
  h.apiFetch.mockResolvedValue({ ok: true, data: { announcement: ending } });
  rt.render(AnnouncementVisit, ending);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(h.custom).toHaveBeenCalledTimes(1);
  expect(h.dismiss).toHaveBeenCalled();
  expect(h.postBeacon).not.toHaveBeenCalled();
});

test('a guest tab hidden before the answer lands shows that answer when it is seen', async () => {
  const page = openPage(false);
  h.apiFetch.mockImplementation(() => {
    page.hidden = true;
    return Promise.resolve({ ok: true, data: { announcement: post(4) } });
  });
  rt.render(AnnouncementVisit, post(4));
  await settle();
  expect(h.custom).not.toHaveBeenCalled();
  revealed(page);
  await settle();
  expect(h.custom).toHaveBeenCalledTimes(1);
  expect(h.apiFetch).toHaveBeenCalledTimes(1);
});

test('a member post closed early counts as seen once', async () => {
  memberPage();
  h.apiFetch.mockResolvedValue({ ok: true, data: { announcement: post(4) } });
  rt.render(AnnouncementVisit, post(4));
  await vi.advanceTimersByTimeAsync(100);
  const { children } = h.custom.mock.calls[0]![0]().props;
  children.at(-1).props.onClick();
  expect(h.postBeacon.mock.calls).toEqual([[seenAnnouncementEndpoint, { userId: 'pilot', revision: 4 }]]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(h.postBeacon).toHaveBeenCalledTimes(1);
});

test('a member post removed at once is not counted as seen', async () => {
  memberPage();
  h.apiFetch.mockResolvedValue({ ok: true, data: { announcement: post(4) } });
  rt.render(AnnouncementVisit, post(4));
  await vi.advanceTimersByTimeAsync(100);
  rt.unmount();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(h.custom).toHaveBeenCalledTimes(1);
  expect(h.dismiss).toHaveBeenCalled();
  expect(h.postBeacon).not.toHaveBeenCalled();
});

test('a member tab hidden before the answer lands asks again when it is seen', async () => {
  const page = memberPage();
  h.apiFetch.mockImplementationOnce(() => {
    page.hidden = true;
    return Promise.resolve({ ok: true, data: { announcement: post(4) } });
  }).mockResolvedValue({ ok: true, data: { announcement: null } });
  rt.render(AnnouncementVisit, post(4));
  await vi.advanceTimersByTimeAsync(100);
  expect(h.custom).not.toHaveBeenCalled();
  revealed(page);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(h.apiFetch).toHaveBeenCalledTimes(2);
  expect(h.custom).not.toHaveBeenCalled();
  expect(h.postBeacon).not.toHaveBeenCalled();
});
