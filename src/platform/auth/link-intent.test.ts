import { beforeEach, describe, expect, it, vi } from 'vitest';

const oauthState = vi.hoisted(() => ({ value: null as unknown, error: null as Error | null }));

vi.mock('better-auth/api', () => ({
  getOAuthState: async () => {
    if (oauthState.error) throw oauthState.error;
    return oauthState.value;
  },
}));

import { readLinkIntent, rebindLinkTarget } from './link-intent';

beforeEach(() => {
  oauthState.value = null;
  oauthState.error = null;
});

describe('readLinkIntent', () => {
  it('refuses a link without server-supplied session identity and never downgrades a state error to sign-in', async () => {
    oauthState.value = { link: { userId: 'user-b' }, linkingSessionId: 'client-supplied' };
    await expect(readLinkIntent()).resolves.toBeNull();
    oauthState.value = { callbackURL: '/' };
    await expect(readLinkIntent()).resolves.toEqual({ linkingUserId: null });
    oauthState.error = new Error('No request state found.');
    await expect(readLinkIntent()).rejects.toThrow('No request state found.');
  });
});

describe('rebindLinkTarget', () => {
  it('rewrites link.userId on the live state object and refuses outside a link callback', async () => {
    const state = { callbackURL: '/', link: { userId: 'user-b', email: 'b@eve.invalid' } };
    oauthState.value = state;
    await rebindLinkTarget('user-a');
    expect(state.link).toEqual({ userId: 'user-a', email: 'b@eve.invalid' });
    oauthState.value = { callbackURL: '/' };
    await expect(rebindLinkTarget('user-a')).rejects.toThrow('outside a link callback');
  });
});
