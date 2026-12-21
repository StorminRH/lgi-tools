import type { NextRequest } from 'next/server';
import { runMutationRoute } from '@/app/api/mutation-route';
import { checkAdmin } from '@/composition/route-guards';
import { editAnnouncementEndpoint, editSchema } from '@/data/announcements/api-contract';
import { ANNOUNCEMENT_TAG, editAnnouncement } from '@/data/announcements/queries';
import { expireNow } from '@/lib/cache-expiry';
import { conflictFailure } from '@/lib/failure';
import { apiResponse } from '@/transport/api-response';
import { readJsonBody } from '@/transport/route-body';

// authz: admin
export async function POST(request: NextRequest): Promise<Response> {
  return runMutationRoute(request, {
    capability: 'admin.edit-announcement',
    endpoint: editAnnouncementEndpoint,
    authorize: checkAdmin,
    parse: (incoming) => readJsonBody(incoming, editSchema),
    handle: async (_, edit) => {
      const saved = await editAnnouncement(edit);
      if (!saved) return apiResponse(editAnnouncementEndpoint, 409, conflictFailure('announcement_changed'));
      expireNow(ANNOUNCEMENT_TAG);
      return apiResponse(editAnnouncementEndpoint, 200, saved);
    },
  });
}
