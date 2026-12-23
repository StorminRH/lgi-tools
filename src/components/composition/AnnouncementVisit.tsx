'use client';

import { useEffect } from 'react';
import { toast } from '@/components/ui/toast';
import { GUEST_COOKIE, seenAnnouncementEndpoint, visitAnnouncementEndpoint, type Announcement } from '@/data/announcements/api-contract';
import { onAnnouncementExpiry } from '@/data/announcements/expiry';
import { useAuth } from '@/platform/auth/components/AuthProvider';
import { useReadIdentity } from '@/platform/auth/read-identity';
import { apiFetch } from '@/transport/api-client';
import { postBeacon } from '@/transport/beacon';
import { showAnnouncement } from './AnnouncementToast';

type Snapshot = Pick<Announcement, 'revision' | 'audience' | 'expiresAt'>;

// How long a member's toast stays up before it counts as seen, so one that a
// cleanup removes at once is shown again on the next visit.
const SEEN_AFTER_MS = 2_000;

/** Records the post as seen after that time, or at once when `now` is called. Null for a guest, whose cookie does this. */
function trackSeen(userId: string | null, revision: number) {
  if (!userId) return null;
  const send = () => postBeacon(seenAnnouncementEndpoint, { userId, revision });
  const timer = setTimeout(send, SEEN_AFTER_MS);
  const cancel = () => clearTimeout(timer);
  return { cancel, now: () => { cancel(); send(); } };
}

// A receipt for a newer post also covers an older one, so a delayed response
// can neither show an old post nor roll the receipt back.
function guestHasSeen(revision: number) {
  const prefix = `${GUEST_COOKIE}=`;
  const seen = document.cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return Number(seen?.slice(prefix.length)) >= revision;
}

function nothingToDeliver(userId: string | null, { audience, revision, expiresAt }: Snapshot, now: number) {
  return now >= expiresAt || audience === (userId ? 'guests' : 'members') || (!userId && guestHasSeen(revision));
}

function whenVisible(signal: AbortSignal, action: () => void) {
  if (signal.aborted) return;
  if (document.hidden) document.addEventListener('visibilitychange', action, { once: true, signal });
  else action();
}

// Mounted in the persistent layout. Wait for a visible visit with a settled
// account, independent of client navigation or active character changes.
// The layout's snapshot describes the slot as the page loaded, so it can only
// skip a visit made then; a tab first seen later asks for the current slot.
export function AnnouncementVisit({ audience, revision, expiresAt }: Pick<Announcement, 'revision' | 'audience' | 'expiresAt'>) {
  const { loading } = useAuth();
  const userId = useReadIdentity()?.userId ?? null;
  useEffect(() => {
    if (loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    let clear: (() => void) | undefined;

    function display(post: Announcement) {
      if (signal.aborted || document.hidden || Date.now() >= post.expiresAt) return;
      if (!userId && guestHasSeen(post.revision)) return;
      const id = `announcement-${post.revision}`;
      const seen = trackSeen(userId, post.revision);
      showAnnouncement(post, id, seen?.now);
      const cancel = onAnnouncementExpiry(post.expiresAt, () => toast.dismiss(id));
      clear = () => {
        seen?.cancel();
        cancel();
        toast.dismiss(id);
      };
      if (!userId) {
        document.cookie = `${GUEST_COOKIE}=${post.revision}; Path=/; SameSite=Lax; Expires=${new Date(post.expiresAt).toUTCString()}`;
      }
    }

    async function visit() {
      const result = await apiFetch(visitAnnouncementEndpoint, { body: { userId }, signal });
      const post = result.ok && result.data.announcement;
      if (!post) return;
      // Hidden since the visit began: ask again once the tab is seen, as another
      // tab may have shown the post by then.
      if (document.hidden) whenVisible(signal, visit);
      // Serialize the guest cookie check and display across competing tabs.
      // A storage policy can refuse the lock; the receipt check still runs then.
      else if (!userId && navigator.locks) navigator.locks.request(GUEST_COOKIE, () => display(post)).catch(() => display(post));
      else display(post);
    }

    const timer = setTimeout(() => {
      if (document.hidden) whenVisible(signal, visit);
      else if (!nothingToDeliver(userId, { audience, revision, expiresAt }, Date.now())) void visit();
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
      clear?.();
    };
  }, [loading, userId, audience, revision, expiresAt]);
  return null;
}
