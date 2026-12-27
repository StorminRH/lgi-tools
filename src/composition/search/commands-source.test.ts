import { expect, onTestFinished, test, vi } from 'vitest';
import type { SearchContext } from '@/platform/search';
import { commandsSearchSource } from './commands-source';
import type { Session } from '@/platform/auth/types';

const signOut = vi.hoisted(() => vi.fn());
const signInSocial = vi.hoisted(() => vi.fn());

vi.mock('@/platform/auth/auth-client', () => ({
  authClient: { signOut, signIn: { social: signInSocial } },
}));

function mockSession(): Session {
  return {
    characterId: 12345,
    name: 'Test Pilot',
    portraitUrl: '',
    role: 'USER',
  };
}

function ctx(over: Partial<SearchContext> = {}): SearchContext {
  return {
    session: null,
    isAdmin: false,
    recents: [],
    ...over,
  };
}

const runCommands = (query: string, c: SearchContext) => commandsSearchSource.search(query, c);

function stubLocation() {
  const location = { href: '' };
  vi.stubGlobal('window', { location });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });
  return location;
}

async function select(label: string, context: SearchContext): Promise<void> {
  const row = (await runCommands('log', context)).find((r) => r.label === label);
  if (!row?.onSelect) throw new Error(`${label} has no onSelect handler`);
  row.onSelect({} as never);
}

test('commands filter by substring', async () => {
  expect((await runCommands('changelog', ctx())).map((r) => r.label)).toEqual(['Open changelog']);
});

test('Log out navigates home only after sign-out succeeds, and stays put when it returns an error or rejects', async () => {
  const location = stubLocation();
  const signedIn = ctx({ session: mockSession() });

  signOut.mockResolvedValue({ data: null, error: { status: 500 } });
  await select('Log out', signedIn);
  await vi.waitFor(() => expect(signOut).toHaveBeenCalled());
  await Promise.resolve();
  expect(location.href).toBe('');

  signOut.mockReset().mockRejectedValue(new TypeError('Failed to fetch'));
  await select('Log out', signedIn);
  await vi.waitFor(() => expect(signOut).toHaveBeenCalled());
  await Promise.resolve();
  expect(location.href).toBe('');

  signOut.mockReset().mockResolvedValue({ data: { success: true }, error: null });
  await select('Log out', signedIn);
  await vi.waitFor(() => expect(location.href).toBe('/'));
});

test('Log in with EVE requests home callbacks and stays on the current page if the request rejects', async () => {
  const location = stubLocation();
  location.href = '/sites';
  signInSocial.mockRejectedValue(new TypeError('Failed to fetch'));

  await select('Log in with EVE', ctx());

  expect(signInSocial).toHaveBeenCalledWith({ provider: 'eve', callbackURL: '/', errorCallbackURL: '/' });
  expect(location.href).toBe('/sites');
});
