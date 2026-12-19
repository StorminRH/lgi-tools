import { readAnnouncement } from '@/data/announcements/queries';
import { requestNow } from '@/lib/request-now';
import { AdminPageFrame } from '../AdminFrame';
import { AdminSection } from '../AdminSection';
import { AnnouncementComposer } from './AnnouncementComposer';

async function loadCurrent() {
  const now = await requestNow();
  const post = await readAnnouncement();
  return {
    revision: post?.revision ?? 0,
    current: post && post.expiresAt > now ? post : null,
  };
}

export default function AnnouncementsPage() {
  return (
    <AdminPageFrame section="announcements" fallbackLabel="Announcements">
      <AdminSection title="Announcements" name="announcements" rows={6} reveal={1} load={loadCurrent}>
        {(initial) => <AnnouncementComposer initial={initial} />}
      </AdminSection>
    </AdminPageFrame>
  );
}
