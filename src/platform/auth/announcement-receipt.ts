import { and, eq, lt } from 'drizzle-orm';
import { db } from '@/db';
import { user } from '@/db/auth-schema';

const unseen = (userId: string, revision: number) =>
  and(eq(user.id, userId), lt(user.lastAnnouncementRevision, revision));

export async function hasUnseenAnnouncement(userId: string, revision: number): Promise<boolean> {
  const rows = await db.select({ id: user.id }).from(user).where(unseen(userId, revision));
  return rows.length === 1;
}

// One receipt covers all the account's devices and characters. A delayed older
// request cannot roll it back.
export async function claimAnnouncement(userId: string, revision: number): Promise<void> {
  await db.update(user).set({ lastAnnouncementRevision: revision }).where(unseen(userId, revision));
}
