import { expect, onTestFinished, test, vi } from 'vitest';
import { useAnnouncementEditor } from './use-announcement-editor';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
const h = vi.hoisted(() => ({ apiFetch: vi.fn(), success: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), ...rt.react }));
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));
vi.mock('@/components/ui/toast', () => ({ toast: { success: h.success } }));

test('only confirmed saves advance the editor and a conflict keeps the draft available', async () => {
  onTestFinished(() => rt.unmount());
  const render = () => rt.render(useAnnouncementEditor, { revision: 0, current: null });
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
  expect(render()).toMatchObject({
    current: posted, revision: 1, error: expect.stringContaining('Reload'),
    gate: { open: true, busy: false, target: replacement },
  });
  expect(h.success).toHaveBeenCalledTimes(1);
});
