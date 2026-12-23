import { runMutationRoute } from '@/app/api/mutation-route';
import { checkUserId } from '@/composition/route-guards';
import { seenAnnouncementEndpoint, seenSchema } from '@/data/announcements/api-contract';
import { claimAnnouncement } from '@/platform/auth/announcement-receipt';
import { apiResponse } from '@/transport/api-response';
import { readJsonBody } from '@/transport/route-body';

// authz: auth
export async function POST(request: Request): Promise<Response> {
  return runMutationRoute(request, {
    capability: 'announcements.seen',
    endpoint: seenAnnouncementEndpoint,
    authorize: checkUserId,
    parse: (incoming) => readJsonBody(incoming, seenSchema),
    handle: async ({ userId }, seen) => {
      // The account may have changed in another tab since the post was shown.
      if (seen.userId === userId) await claimAnnouncement(userId, seen.revision);
      return apiResponse(seenAnnouncementEndpoint, 204);
    },
  });
}
