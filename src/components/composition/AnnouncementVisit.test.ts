import { renderToStaticMarkup } from 'react-dom/server';
import { expect, onTestFinished, test, vi } from 'vitest';
import { settle } from '@/lib/__tests__/hook-runtime';
import { AnnouncementVisit } from './AnnouncementVisit';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
const h = vi.hoisted(() => ({ apiFetch: vi.fn(), custom: vi.fn(), dismiss: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), ...rt.react }));
vi.mock('@/platform/auth/components/AuthProvider', () => ({ useAuth: () => ({ loading: false }) }));
vi.mock('@/platform/auth/read-identity', () => ({ useReadIdentity: () => null }));
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));
vi.mock('@/components/ui/toast', () => ({ toast: h }));

test('a hidden guest tab waits, shows the shared toast, then skips the next visit through expiry', async () => {
  const page = Object.assign(new EventTarget(), { hidden: true, cookie: '' });
  vi.stubGlobal('document', page);
  onTestFinished(() => {
    rt.unmount();
    vi.unstubAllGlobals();
  });
  const post = {
    revision: 7, expiresAt: Date.now() + 172_800_000, kind: 'feature',
    title: 'New map', message: 'Try it now', audience: 'everyone',
  } as const;
  h.apiFetch.mockResolvedValue({ ok: true, data: { announcement: post } });
  const render = () => rt.render(AnnouncementVisit, post);
  render();
  await settle();
  expect(h.apiFetch).not.toHaveBeenCalled();
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  await settle();
  expect(h.custom).toHaveBeenCalledTimes(1);
  const html = renderToStaticMarkup(h.custom.mock.calls[0]![0]());
  expect(html).toContain('New map');
  expect(html).toContain('Got it');
  expect(page.cookie).toContain('lgi_announcement=7');
  expect(page.cookie).toContain(new Date(post.expiresAt).toUTCString());
  rt.unmount();
  render();
  await settle();
  expect(h.apiFetch).toHaveBeenCalledTimes(1);
});
