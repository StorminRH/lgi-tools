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

// How long a member's toast stays up in a visible tab before it counts as seen,
// so one that a cleanup removes at once is shown again on the next visit.
const SEEN_AFTER_MS = 2_000;

/**
 * Records the post as seen once, after that time or as soon as `now` is called.
 * Hiding the tab starts the time again. Null for a guest, whose cookie does this.
 */
function trackSeen(userId: string | null, revision: number) {
  if (!userId) return null;
  const waiting = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(timer);
    waiting.abort();
  };
  const now = () => {
    if (waiting.signal.aborted) return;
    cancel();
    postBeacon(seenAnnouncementEndpoint, { userId, revision });
  };
  const restart = () => {
    clearTimeout(timer);
    if (!document.hidden) timer = setTimeout(now, SEEN_AFTER_MS);
  };
  document.addEventListener('visibilitychange', restart, { signal: waiting.signal });
  restart();
  return { cancel, now };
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
      const remove = () => {
        seen?.cancel();
        toast.dismiss(id);
      };
      const cancel = onAnnouncementExpiry(post.expiresAt, remove);
      clear = () => {
        cancel();
        remove();
      };
      if (!userId) {
        document.cookie = `${GUEST_COOKIE}=${post.revision}; Path=/; SameSite=Lax; Expires=${new Date(post.expiresAt).toUTCString()}`;
      }
    }

    // Serialize the guest cookie check and display across competing tabs.
    // A storage policy can refuse the lock; the receipt check still runs then.
    function displayToGuest(post: Announcement) {
      if (navigator.locks) navigator.locks.request(GUEST_COOKIE, () => display(post)).catch(() => display(post));
      else display(post);
    }

    async function visit() {
      const result = await apiFetch(visitAnnouncementEndpoint, { body: { userId }, signal });
      const post = result.ok && result.data.announcement;
      if (!post) return;
      if (!userId) whenVisible(signal, () => displayToGuest(post));
      // Hidden since the visit began: ask again once the tab is seen, as another
      // tab may have shown the post by then.
      else if (document.hidden) whenVisible(signal, visit);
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
