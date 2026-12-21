import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { AnnouncementContent } from './api-contract';

export const siteAnnouncement = pgTable('site_announcement', {
  slot: integer('slot').primaryKey(),
  revision: integer('revision').notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  kind: text('kind').$type<AnnouncementContent['kind']>().notNull(),
  audience: text('audience').$type<AnnouncementContent['audience']>().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});
