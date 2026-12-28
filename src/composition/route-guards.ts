import { redirect } from 'next/navigation';
import {
  forbiddenFailure,
  type FailureResult,
  unauthenticatedFailure,
} from '@/lib/failure';
import type { auth } from '@/composition/auth';
import { authErrorHref } from '@/composition/auth-error';
import { getCurrentUserId, getFullSession, getStoredSession } from '@/composition/session';
import { accountBelongsToUser } from '@/platform/auth/linked-characters';

export type BetterAuthSession = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;

export type SessionCheckResult =
  | { ok: true; session: BetterAuthSession }
  | FailureResult;

// Every guard reads through getFullSession, so each signed-in request schedules the authorization check.
export async function checkSession(): Promise<SessionCheckResult> {
  const session = await getFullSession();
  if (!session) {
    return { ok: false, failure: unauthenticatedFailure() };
  }
  return { ok: true, session };
}

/** The caller's admin session, confirmed against the database; anyone the cookie already rules out costs no query. */
async function adminSession(): Promise<BetterAuthSession | null> {
  if (!(await getFullSession())?.isAdmin) return null;
  const stored = await getStoredSession();
  if (!stored?.isAdmin) return null;
  if (stored.role === 'ADMIN') return stored;
  // A character can be unlinked before the active identity on the user row is repaired.
  if (stored.characterId === null || !(await accountBelongsToUser(stored.user.id, stored.characterId))) return null;
  return stored;
}

export async function checkAdmin(): Promise<SessionCheckResult> {
  const session = await adminSession();
  if (!session) {
    return { ok: false, failure: forbiddenFailure() };
  }
  return { ok: true, session };
}

export type UserIdCheckResult =
  | { ok: true; userId: string }
  | FailureResult;

export async function checkUserId(): Promise<UserIdCheckResult> {
  const userId = await getCurrentUserId();
  if (!userId) {
    return { ok: false, failure: unauthenticatedFailure() };
  }
  return { ok: true, userId };
}

/** Page guard for signed-in screens: sends a signed-out visitor home with the login notice. */
export async function requireSessionPage(): Promise<BetterAuthSession> {
  const session = await getFullSession();
  if (!session) {
    redirect(authErrorHref('login_required'));
  }
  return session;
}

export async function requireAdminPage(): Promise<BetterAuthSession> {
  const session = await adminSession();
  if (!session) {
    redirect(authErrorHref('admin_required'));
  }
  return session;
}
