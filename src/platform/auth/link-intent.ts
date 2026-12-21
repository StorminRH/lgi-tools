import { getOAuthState } from 'better-auth/api';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { session } from '@/db/auth-schema';

/** Better Auth checks the initiating session after getUserInfo. Ownership changes need that check first. */
export async function readLinkIntent() {
  const state = await getOAuthState();
  if (!state?.link) return { linkingUserId: null };
  const linkingSessionId = state.serverContext?.linkingSessionId;
  if (typeof linkingSessionId !== 'string') return null;
  const linkingUserId = state.link.userId;
  const [source] = await db.select({ expiresAt: session.expiresAt }).from(session)
    .where(and(eq(session.id, linkingSessionId), eq(session.userId, linkingUserId)));
  if (!source || source.expiresAt <= new Date()) return null;
  return { linkingUserId, linkingSessionId };
}

/**
 * Points Better Auth's pending link branch at the survivor. Better Auth 1.7
 * destructures `link` from the same state object getOAuthState() returns
 * (pinned by link-merge.spike.test.ts), so its own same-user relink path then
 * writes the fresh tokens and redirects to the success callbackURL.
 */
export async function rebindLinkTarget(survivorUserId: string): Promise<void> {
  const state = await getOAuthState();
  if (!state?.link) throw new Error('rebindLinkTarget called outside a link callback');
  state.link.userId = survivorUserId;
}
