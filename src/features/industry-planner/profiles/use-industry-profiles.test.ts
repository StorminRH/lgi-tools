import { beforeEach, expect, test, vi } from 'vitest';
import { settle } from '@/lib/__tests__/hook-runtime';
import { currentReadIdentity, publishReadIdentity } from '@/platform/auth/read-identity';
import { apiProblem } from '@/transport/__tests__/failed-outcomes';
import {
  deleteIndustryProfileEndpoint,
  duplicateIndustryProfileEndpoint,
  industryProfilesEndpoint,
  type IndustryProfileRow,
} from './api-contract';
import { emptyProfileDocument } from './profile-document';

const h = vi.hoisted(() => ({ apiFetch: vi.fn(), notify: vi.fn() }));
const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());

vi.mock('react', () => rt.react);
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));
vi.mock('@/components/ui/toast', () => ({ toast: { error: h.notify } }));
vi.mock('@/lib/retry', () => ({ readWithRetries: (read: () => Promise<unknown>) => read().catch(() => null) }));

import { useIndustryProfiles } from './use-industry-profiles';

const profile: IndustryProfileRow = {
  id: 'a-profile', name: 'Private production line', revision: 1,
  document: emptyProfileDocument(), updatedAt: '2026-10-03T00:00:00Z',
};
const ok = (profiles: IndustryProfileRow[]) => ({ ok: true, data: { profiles } });

function ProfilesHarness() {
  return useIndustryProfiles(currentReadIdentity() !== null);
}

function render() {
  return rt.render(ProfilesHarness);
}

beforeEach(() => {
  publishReadIdentity(null);
  publishReadIdentity({ userId: 'account-a', characterId: 7 });
  rt.unmount();
  h.apiFetch.mockReset();
  h.notify.mockReset();
});

test('same-identity remounts keep their profiles while a background refresh fails', async () => {
  h.apiFetch.mockResolvedValueOnce(ok([profile]));
  expect(render().profiles).toBeNull();
  await settle();
  expect(render().profiles).toEqual([profile]);
  rt.unmount();
  h.apiFetch.mockResolvedValueOnce({ ok: false });
  expect(render().profiles).toEqual([profile]);
  await settle();
  expect(render().profiles).toEqual([profile]);
});

test('an incomplete profile mutation returns immediately and forwards the recovery deadline to fetch', async () => {
  h.apiFetch.mockResolvedValueOnce(ok([profile]));
  render();
  await settle();
  const document = emptyProfileDocument();
  document.facilities.push({ kind: 'station', id: 'station', name: 'Station', systemId: 42, categories: [] });
  const copy = { ...profile, id: 'copy', document };
  h.apiFetch.mockResolvedValueOnce({ ok: true, data: { profiles: [profile, copy], id: copy.id } });
  h.apiFetch.mockImplementationOnce((_endpoint, { signal }: { signal: AbortSignal }) =>
    new Promise(resolve => signal.addEventListener('abort', () => resolve({ ok: false }), { once: true })));
  expect(await render().duplicate(profile.id, copy.name)).toBe(copy.id);
  expect(h.apiFetch).toHaveBeenLastCalledWith(industryProfilesEndpoint, {
    cache: 'no-store', signal: expect.any(AbortSignal),
  });
  const signal = h.apiFetch.mock.calls.at(-1)![1].signal as AbortSignal;
  h.apiFetch.mockResolvedValueOnce(ok([profile]));
  expect(await render().remove(copy.id)).toBe(true);
  expect(signal.aborted).toBe(true);
  expect(render().profiles).toEqual([profile]);
});

test('an account change masks local profiles and failure state before its next read settles', async () => {
  h.apiFetch.mockResolvedValueOnce(ok([profile]));
  render();
  await settle();
  expect(render().profiles).toEqual([profile]);
  publishReadIdentity({ userId: 'account-b', characterId: 7 });
  h.apiFetch.mockResolvedValueOnce({ ok: false });
  expect(render()).toMatchObject({ profiles: null, listFailed: false, busy: false });
  await settle();
  expect(render()).toMatchObject({ profiles: null, listFailed: true });
  publishReadIdentity(null);
  expect(render()).toMatchObject({ profiles: null, listFailed: false, busy: false });
});

test('a late create cannot publish old profiles, return its id, or clear a new identity busy state', async () => {
  h.apiFetch.mockResolvedValueOnce(ok([profile]));
  render();
  await settle();
  let resolve!: (value: unknown) => void;
  h.apiFetch.mockReturnValueOnce(new Promise((yes) => { resolve = yes; }));
  const created = render().create('A new line', emptyProfileDocument());
  await settle();
  expect(render().busy).toBe(true);
  publishReadIdentity({ userId: 'account-b', characterId: 8 });
  h.apiFetch.mockReturnValueOnce(new Promise(() => {}));
  expect(render()).toMatchObject({ profiles: null, busy: false });
  resolve({ ok: true, data: { profiles: [profile], id: 'a-new-profile' } });
  expect(await created).toBeNull();
  expect(render()).toMatchObject({ profiles: null, busy: false });
  expect(h.notify).not.toHaveBeenCalled();
});

test('deleting a profile publishes the returned list and remembers it across a same-account remount', async () => {
  h.apiFetch.mockResolvedValueOnce(ok([profile]));
  render();
  await settle();
  let resolve!: (value: unknown) => void;
  h.apiFetch.mockReturnValueOnce(new Promise((yes) => { resolve = yes; }));
  const deleted = render().remove(profile.id);
  await settle();
  expect(render().busy).toBe(true);
  expect(h.apiFetch).toHaveBeenLastCalledWith(deleteIndustryProfileEndpoint, { body: { id: profile.id } });
  resolve(ok([]));
  expect(await deleted).toBe(true);
  expect(render()).toMatchObject({ profiles: [], busy: false });
  rt.unmount();
  h.apiFetch.mockReturnValueOnce(new Promise(() => {}));
  expect(render()).toMatchObject({ profiles: [], busy: false });
  expect(h.notify).not.toHaveBeenCalled();
});

test.each([
  ['refused', "Your session has ended. Sign in again."],
  ['rejected', "Couldn't delete the profile."],
] as const)('a %s delete preserves profiles, clears busy and reports the failure', async (failure, message) => {
  h.apiFetch.mockResolvedValueOnce(ok([profile]));
  render();
  await settle();
  if (failure === 'refused') h.apiFetch.mockResolvedValueOnce(apiProblem(401, 'unauthenticated'));
  else h.apiFetch.mockRejectedValueOnce(new Error('offline'));
  expect(await render().remove(profile.id)).toBe(false);
  expect(render()).toMatchObject({ profiles: [profile], busy: false });
  expect(h.notify).toHaveBeenCalledExactlyOnceWith(message);
});

test('duplicating a profile deleted elsewhere says so rather than that the create failed', async () => {
  h.apiFetch.mockResolvedValueOnce(ok([profile]));
  render();
  await settle();
  h.apiFetch.mockResolvedValueOnce(apiProblem(404, 'profile_missing'));
  expect(await render().duplicate(profile.id, 'Private production line copy')).toBeNull();
  expect(h.apiFetch).toHaveBeenLastCalledWith(duplicateIndustryProfileEndpoint, {
    body: { id: profile.id, name: 'Private production line copy' },
  });
  expect(render()).toMatchObject({ profiles: [profile], busy: false });
  expect(h.notify).toHaveBeenCalledExactlyOnceWith('This profile was deleted somewhere else.');
});

test.each([
  { userId: 'account-b', characterId: 7 },
  { userId: 'account-a', characterId: 8 },
  null,
])('a stale remove callback after changing identity to %j dispatches nothing', async (next) => {
  h.apiFetch.mockResolvedValueOnce(ok([profile]));
  render();
  await settle();
  const oldRemove = render().remove;
  publishReadIdentity(next);
  expect(await oldRemove(profile.id)).toBe(false);
  expect(h.apiFetch).toHaveBeenCalledOnce();
  expect(h.notify).not.toHaveBeenCalled();
});

test('a signed-out reader cannot dispatch a delete', async () => {
  publishReadIdentity(null);
  expect(await render().remove(profile.id)).toBe(false);
  expect(h.apiFetch).not.toHaveBeenCalled();
  expect(render().busy).toBe(false);
});

test('changing identity cancels a delete queued behind an old account read', async () => {
  let resolve!: (value: unknown) => void;
  h.apiFetch.mockReturnValueOnce(new Promise((yes) => { resolve = yes; }));
  const deleted = render().remove(profile.id);
  await settle();
  expect(h.apiFetch).toHaveBeenCalledExactlyOnceWith(industryProfilesEndpoint, { cache: 'no-store' });
  publishReadIdentity({ userId: 'account-b', characterId: 8 });
  h.apiFetch.mockReturnValueOnce(new Promise(() => {}));
  expect(render()).toMatchObject({ profiles: null, busy: false });
  resolve(ok([profile]));
  expect(await deleted).toBe(false);
  expect(h.apiFetch).toHaveBeenCalledTimes(2);
  expect(h.apiFetch.mock.calls.every(([endpoint]) => endpoint === industryProfilesEndpoint)).toBe(true);
  expect(render()).toMatchObject({ profiles: null, busy: false });
  expect(h.notify).not.toHaveBeenCalled();
});

test('a late old-account delete cannot replace new profiles or clear the new account delete in progress', async () => {
  h.apiFetch.mockResolvedValueOnce(ok([profile]));
  render();
  await settle();
  let resolveOld!: (value: unknown) => void;
  h.apiFetch.mockReturnValueOnce(new Promise((yes) => { resolveOld = yes; }));
  const oldDeleted = render().remove(profile.id);
  await settle();
  const nextProfile = { ...profile, id: 'b-profile', name: 'Another account line' };
  publishReadIdentity({ userId: 'account-b', characterId: 8 });
  h.apiFetch.mockResolvedValueOnce(ok([nextProfile]));
  expect(render()).toMatchObject({ profiles: null, busy: false });
  await settle();
  expect(render().profiles).toEqual([nextProfile]);
  let resolveNew!: (value: unknown) => void;
  h.apiFetch.mockReturnValueOnce(new Promise((yes) => { resolveNew = yes; }));
  const newDeleted = render().remove(nextProfile.id);
  await settle();
  expect(render().busy).toBe(true);
  resolveOld(ok([]));
  expect(await oldDeleted).toBe(false);
  expect(render()).toMatchObject({ profiles: [nextProfile], busy: true });
  resolveNew(ok([]));
  expect(await newDeleted).toBe(true);
  expect(render()).toMatchObject({ profiles: [], busy: false });
  expect(h.notify).not.toHaveBeenCalled();
});
