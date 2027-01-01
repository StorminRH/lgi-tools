import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { requireSessionPage } from '@/composition/route-guards';
import { requestNow } from '@/lib/request-now';
import { getCorporationsFirstDraw } from '@/composition/sync/corp-structures-sync';
import { accountPageSettings } from '@/platform/page-settings/account';
import { resolvePageControls } from '@/platform/page-settings/controls';
import { QuietSectionHead } from '@/components/ui/section-head';
import { CorporationsLive } from './corporations-live';
import { settingsNeedsCorpSharing } from './corporations-view';

async function CorporationsContent() {
  const session = await requireSessionPage();

  const models = resolvePageControls(accountPageSettings);
  if (!settingsNeedsCorpSharing(models) || session.characterId === null) return null;
  const response = await getCorporationsFirstDraw(session.user.id);
  return <CorporationsLive initial={{
    owner: { userId: session.user.id, characterId: session.characterId },
    readAt: await requestNow(),
    response,
    needsRefresh: response.refreshing !== false,
  }} />;
}

export default function CorporationsSettingsPage() {
  return (
    <>
      <QuietSectionHead title="Corporations" />
      <Suspense
        fallback={<Skeleton label="Loading corporations" className="h-40 w-full rounded-card" />}
      >
        <CorporationsContent />
      </Suspense>
    </>
  );
}
