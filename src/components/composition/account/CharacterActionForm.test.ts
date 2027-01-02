import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { switchCharacterEndpoint, unlinkCharacterEndpoint } from '@/platform/auth/api-contract';
import { apiProblem, networkDown, protocolFailure } from '@/transport/__tests__/failed-outcomes';
import { CharacterActionForm } from './CharacterActionForm';

const rt = await vi.hoisted(async () =>
  (await import('@/lib/__tests__/hook-runtime')).createHookRuntime(),
);
const h = vi.hoisted(() => ({
  refetch: vi.fn(),
  refresh: vi.fn(),
  apiFetch: vi.fn(),
  error: vi.fn(),
  renew: vi.fn(),
}));

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...rt.react }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: h.refresh }) }));
vi.mock('@/platform/auth/auth-client', () => ({ authClient: { useSession: () => ({ refetch: h.refetch }) } }));
vi.mock('@/platform/auth/read-identity', () => ({ renewReadIdentity: h.renew }));
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));
vi.mock('@/components/ui/toast', () => ({ toast: { error: h.error } }));

const characterId = 90_000_012;
const event = { preventDefault: vi.fn() };

function form(action: 'switch' | 'unlink', disabled = false) {
  const element = rt.render(CharacterActionForm, { action, characterId, disabled }) as ReactElement<{
    disabled: boolean;
    onSubmit: (submitted: typeof event) => Promise<void>;
  }>;
  return element.props;
}

beforeEach(() => {
  vi.resetAllMocks();
  h.apiFetch.mockResolvedValue({ ok: true, status: 200, data: { ok: true } });
});

afterEach(() => {
  rt.unmount();
});

test.each([
  { action: 'switch', endpoint: switchCharacterEndpoint },
  { action: 'unlink', endpoint: unlinkCharacterEndpoint },
] as const)('submits $action once and waits for session reconciliation before refreshing the page', async ({ action, endpoint }) => {
  const session = Promise.withResolvers<void>();
  h.refetch.mockReturnValueOnce(session.promise);
  const pending = form(action).onSubmit(event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(form(action).disabled).toBe(true);
  await form(action).onSubmit(event);
  expect(h.apiFetch).toHaveBeenCalledExactlyOnceWith(endpoint, { body: { characterId } });
  expect(h.refetch).toHaveBeenCalledOnce();
  expect(h.refresh).not.toHaveBeenCalled();
  expect(h.renew).not.toHaveBeenCalled();
  session.resolve();
  await pending;
  expect(h.refresh).toHaveBeenCalledOnce();
  // A switch changes the identity itself; an unlink can leave it equal.
  expect(h.renew).toHaveBeenCalledTimes(action === 'unlink' ? 1 : 0);
  expect(form(action).disabled).toBe(false);
  expect(h.error).not.toHaveBeenCalled();
});

test('an only-character unlink ignores a forced submit', async () => {
  await form('unlink', true).onSubmit(event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(h.apiFetch).not.toHaveBeenCalled();
  expect(h.refetch).not.toHaveBeenCalled();
  expect(h.refresh).not.toHaveBeenCalled();
});

test.each([
  { action: 'unlink', failure: apiProblem(400, 'last_character'), message: "You can't unlink your only character." },
  { action: 'switch', failure: apiProblem(400, 'not_linked'), message: "That character isn't linked to your account." },
  { action: 'unlink', failure: apiProblem(500, 'unlink_cleanup_failed'), message: 'Character removed, but some cleanup failed.' },
  { action: 'unlink', failure: protocolFailure(), message: 'Could not remove that character.' },
  { action: 'switch', failure: networkDown(), message: 'Could not change your active character. Check your connection and try again.' },
] as const)('reports "$message" and reconciles both views even when the response is lost', async ({ action, failure, message }) => {
  h.apiFetch.mockResolvedValueOnce(failure);
  await form(action).onSubmit(event);
  expect(h.error).toHaveBeenCalledExactlyOnceWith(message);
  expect(h.refetch).toHaveBeenCalledExactlyOnceWith({ query: { disableCookieCache: true } });
  expect(h.renew).toHaveBeenCalledTimes(action === 'unlink' ? 1 : 0);
  expect(h.refresh).toHaveBeenCalledOnce();
  expect(form(action).disabled).toBe(false);
});

test('releases the busy state when a session refetch throws', async () => {
  const failure = new Error('session unavailable');
  h.refetch.mockRejectedValueOnce(failure);
  await expect(form('switch').onSubmit(event)).rejects.toBe(failure);
  expect(form('switch').disabled).toBe(false);
  expect(h.refresh).not.toHaveBeenCalled();
});
