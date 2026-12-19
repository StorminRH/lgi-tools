import { and, eq } from 'drizzle-orm';
import { cacheLife, cacheTag } from 'next/cache';
import { db } from '@/db';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import type { Announcement, AnnouncementEdit } from './api-contract';
import { siteAnnouncement as slot } from './schema';

export const ANNOUNCEMENT_TAG = 'site-announcement';
const singleSlot = eq(slot.slot, 1);

function snapshot(row: typeof slot.$inferSelect): Announcement {
  const { title, message, kind, audience, revision, expiresAt } = row;
  return { title, message, kind, audience, revision, expiresAt: expiresAt.getTime() };
}

export async function readAnnouncement(): Promise<Announcement | null> {
  const [row] = await withColdStartRetry(() => db.select().from(slot).where(singleSlot));
  return row ? snapshot(row) : null;
}

// Cache the shared slot only. Visibility, identity and expiry are visit-specific.
export async function cachedAnnouncement() {
  'use cache: remote';
  cacheTag(ANNOUNCEMENT_TAG);
  cacheLife('max');
  return readAnnouncement();
}

// A stale editor or replay cannot replace a newer post or extend its lifetime.
// Retain the revision on expiry so an older post can never reappear.
export async function editAnnouncement(edit: AnnouncementEdit): Promise<Announcement | null> {
  const revision = edit.revision + 1;
  const current = and(singleSlot, eq(slot.revision, edit.revision));
  if (edit.action === 'withdraw') {
    const [row] = await db.update(slot).set({ revision, expiresAt: new Date() }).where(current).returning();
    return row ? snapshot(row) : null;
  }

  const { title, message, audience, kind, hours } = edit;
  const values = { title, message, audience, kind, revision, expiresAt: new Date(Date.now() + hours * 3_600_000) };
  const [row] = edit.revision === 0
    ? await db.insert(slot).values({ slot: 1, ...values }).onConflictDoNothing().returning()
    : await db.update(slot).set(values).where(current).returning();
  return row ? snapshot(row) : null;
}
