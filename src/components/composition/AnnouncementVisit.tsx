'use client';

import { useEffect } from 'react';
import { toast } from '@/components/ui/toast';
import { GUEST_COOKIE, visitAnnouncementEndpoint, type Announcement } from '@/data/announcements/api-contract';
import { onAnnouncementExpiry } from '@/data/announcements/expiry';
import { useAuth } from '@/platform/auth/components/AuthProvider';
import { useReadIdentity } from '@/platform/auth/read-identity';
import { apiFetch } from '@/transport/api-client';
import { showAnnouncement } from './AnnouncementToast';

function guestHasSeen(revision: number) {
  return document.cookie.split(';').some((part) => part.trim() === `${GUEST_COOKIE}=${revision}`);
}

function whenVisible(signal: AbortSignal, action: () => void) {
  if (signal.aborted) return;
  if (document.hidden) document.addEventListener('visibilitychange', action, { once: true, signal });
  else action();
}

// Mounted in the persistent layout. Wait for a visible visit with a settled
// account, independent of client navigation or active character changes.
export function AnnouncementVisit({ audience, revision, expiresAt }: Pick<Announcement, 'revision' | 'audience' | 'expiresAt'>) {
  const { loading } = useAuth();
  const userId = useReadIdentity()?.userId ?? null;
  useEffect(() => {
    if (loading || audience === (userId ? 'guests' : 'members')) return;
    const controller = new AbortController();
    const { signal } = controller;
    let clear: (() => void) | undefined;

    function display(post: Announcement) {
      if (signal.aborted || document.hidden || Date.now() >= post.expiresAt) return;
      if (!userId && guestHasSeen(post.revision)) return;
      const id = `announcement-${post.revision}`;
      showAnnouncement(post, id);
      const cancel = onAnnouncementExpiry(post.expiresAt, () => toast.dismiss(id));
      clear = () => {
        cancel();
        toast.dismiss(id);
      };
      if (!userId) {
        document.cookie = `${GUEST_COOKIE}=${post.revision}; Path=/; SameSite=Lax; Expires=${new Date(post.expiresAt).toUTCString()}`;
      }
    }

    async function visit() {
      if (Date.now() >= expiresAt || (!userId && guestHasSeen(revision))) return;
      const result = await apiFetch(visitAnnouncementEndpoint, { body: { userId }, signal });
      const post = result.ok && result.data.announcement;
      if (!post) return;
      whenVisible(signal, () => {
        // Serialize the guest cookie check and display across competing tabs.
        if (!userId && navigator.locks) void navigator.locks.request(GUEST_COOKIE, () => display(post));
        else display(post);
      });
    }

    const timer = setTimeout(() => whenVisible(signal, visit), 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
      clear?.();
    };
  }, [loading, userId, audience, revision, expiresAt]);
  return null;
}
