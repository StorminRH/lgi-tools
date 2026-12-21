import { and, eq, lt } from 'drizzle-orm';
import { db } from '@/db';
import { user } from '@/db/auth-schema';

// Only one concurrent visit can advance the account's receipt, across all
// devices and characters. A delayed older request cannot roll it back.
export async function claimAnnouncement(userId: string, revision: number): Promise<boolean> {
  const rows = await db.update(user)
    .set({ lastAnnouncementRevision: revision })
    .where(and(eq(user.id, userId), lt(user.lastAnnouncementRevision, revision)))
    .returning({ id: user.id });
  return rows.length === 1;
}
