import { describe, expect, it, vi } from 'vitest';
import { createDbTestHarness, seedUser } from '@/db/__tests__/support/db-test-harness';
import { readAnnouncement } from '@/data/announcements/queries';
import { postJson } from '@/lib/__tests__/route-requests';
import { forbiddenFailure } from '@/lib/failure';
import { POST as edit } from '../admin/announcements/route';
import { POST as visit } from './route';
import { POST as seen } from './seen/route';

const auth = vi.hoisted(() => ({ checkAdmin: vi.fn(), checkUserId: vi.fn(), getCurrentUserId: vi.fn() }));
vi.mock('@/composition/session', () => auth);
vi.mock('@/composition/route-guards', () => auth);
vi.mock('@/data/telemetry/usage-events', () => ({ emitUsageEvent: vi.fn() }));
vi.mock('next/cache', () => ({ cacheTag: vi.fn(), cacheLife: vi.fn(), revalidateTag: vi.fn() }));

const harness = await createDbTestHarness({
  schema: 'test_announcements',
  tables: ['user', 'site_announcement'],
  steerDbProxy: true,
  resetBetweenTests: 'truncate',
});

const draft = {
  action: 'publish', title: 'Hello', message: 'Welcome', kind: 'update',
  audience: 'everyone', revision: 0, hours: 48,
};
function submit(body: unknown) {
  return edit(postJson('/api/admin/announcements', body));
}

async function receive(userId: string | null, cookie = '') {
  const result = await visit(postJson('/api/announcements', { userId }, { headers: { cookie } }));
  expect(result.status).toBe(200);
  return (await result.json()).announcement;
}

async function show(userId: string, revision: number) {
  expect((await seen(postJson('/api/announcements/seen', { userId, revision }))).status).toBe(204);
}

describe.skipIf(!harness.reachable)('announcement visits', () => {
  it('gates editing and offers a post until the account has seen it', async () => {
    auth.checkAdmin.mockResolvedValue({ ok: false, failure: forbiddenFailure() });
    expect((await submit(draft)).status).toBe(403);
    auth.checkAdmin.mockResolvedValue({ ok: true });
    expect((await submit({ ...draft, hours: 0 })).status).toBe(400);
    expect((await submit({ ...draft, audience: 'members' })).status).toBe(200);
    auth.getCurrentUserId.mockResolvedValue(null);
    expect(await receive(null)).toBeNull();
    await seedUser(harness.db, 'pilot');
    auth.getCurrentUserId.mockResolvedValue('pilot');
    expect(await receive('other')).toBeNull();
    auth.checkUserId.mockResolvedValue({ ok: true, userId: 'pilot' });
    // A visit whose answer never reached the screen leaves the post unseen.
    expect(await receive('pilot')).toMatchObject({ title: 'Hello', revision: 1 });
    await show('other', 1);
    expect(await receive('pilot')).toMatchObject({ revision: 1 });
    await Promise.all([show('pilot', 1), show('pilot', 1)]);
    expect(await receive('pilot')).toBeNull();
    expect((await submit({ ...draft, audience: 'members', revision: 1 })).status).toBe(200);
    await show('pilot', 2);
    await show('pilot', 1);
    expect(await receive('pilot')).toBeNull();
  });

  it('replaces the slot, respects guest cookies and never falls back after withdrawal', async () => {
    auth.checkAdmin.mockResolvedValue({ ok: true });
    auth.getCurrentUserId.mockResolvedValue(null);
    expect((await submit(draft)).status).toBe(200);
    expect(await receive(null, 'lgi_announcement=1')).toBeNull();
    expect(await readAnnouncement()).toMatchObject({ title: 'Hello', revision: 1 });
    expect((await submit({ ...draft, title: 'Latest', revision: 1, audience: 'guests' })).status).toBe(200);
    expect((await submit({ action: 'withdraw', revision: 1 })).status).toBe(409);
    expect(await receive(null, 'lgi_announcement=1')).toMatchObject({ title: 'Latest', revision: 2 });
    expect((await submit({ action: 'withdraw', revision: 2 })).status).toBe(200);
    expect(await receive(null)).toBeNull();
  });
});
