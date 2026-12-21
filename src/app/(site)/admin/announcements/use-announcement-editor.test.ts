import { expect, onTestFinished, test, vi } from 'vitest';
import type { AnnouncementSlot } from '@/data/announcements/api-contract';
import { useAnnouncementEditor } from './use-announcement-editor';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
const h = vi.hoisted(() => ({ apiFetch: vi.fn(), success: vi.fn(), error: vi.fn(), refresh: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), ...rt.react }));
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));
vi.mock('@/components/ui/toast', () => ({ toast: { success: h.success, error: h.error } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: h.refresh }) }));

test('only confirmed saves advance the editor, and a conflict refreshes to the live slot for a new confirmation', async () => {
  onTestFinished(() => rt.unmount());
  let initial: AnnouncementSlot = { revision: 0, current: null };
  const render = () => rt.render(useAnnouncementEditor, initial);
  const content = { title: 'Status', message: 'Prices refreshed', audience: 'everyone', kind: 'update' } as const;
  const posted = { ...content, revision: 1, expiresAt: Date.now() + 172_800_000 };
  const draft = { ...content, action: 'publish', revision: 0, hours: 48 } as const;
  render().gate.request(draft);
  expect(h.apiFetch).not.toHaveBeenCalled();
  h.apiFetch.mockResolvedValueOnce({ ok: true, data: posted });
  expect(await render().save()).toBe(true);
  expect(render()).toMatchObject({ current: posted, revision: 1, gate: { open: false } });

  const replacement = { ...draft, title: 'Another update', revision: 1 };
  render().gate.request(replacement);
  h.apiFetch.mockResolvedValueOnce({ ok: false, kind: 'api', status: 409 });
  expect(await render().save()).toBe(false);
  expect(h.refresh).toHaveBeenCalledTimes(1);
  expect(h.error).toHaveBeenCalledWith(expect.stringContaining('Review the live post'));
  expect(render()).toMatchObject({ current: posted, revision: 1, gate: { open: false } });

  const live = { ...content, title: 'Posted elsewhere', revision: 2, expiresAt: posted.expiresAt };
  initial = { revision: 2, current: live };
  expect(render()).toMatchObject({ current: live, revision: 2 });
  expect(render()).toMatchObject({ current: live, revision: 2 });
  expect(h.success).toHaveBeenCalledTimes(1);
});

test('a failed request keeps the dialog open for a retry', async () => {
  onTestFinished(() => rt.unmount());
  const initial: AnnouncementSlot = { revision: 0, current: null };
  const render = () => rt.render(useAnnouncementEditor, initial);
  render().gate.request({ action: 'withdraw', revision: 0 });
  h.apiFetch.mockResolvedValueOnce({ ok: false, kind: 'network' });
  expect(await render().save()).toBe(false);
  expect(render()).toMatchObject({ error: expect.stringContaining('connection'), gate: { open: true, busy: false } });
});
