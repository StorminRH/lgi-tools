import type { NextRequest } from 'next/server';
import { allowAnonymous, runMutationRoute } from '@/app/api/mutation-route';
import { getCurrentUserId } from '@/composition/session';
import { GUEST_COOKIE, visitAnnouncementEndpoint, visitSchema } from '@/data/announcements/api-contract';
import { cachedAnnouncement } from '@/data/announcements/queries';
import { hasUnseenAnnouncement } from '@/platform/auth/announcement-receipt';
import { apiResponse } from '@/transport/api-response';
import { readJsonBody } from '@/transport/route-body';

async function forVisitor(request: NextRequest, expectedUserId: string | null) {
  const post = await cachedAnnouncement();
  if (!post || post.expiresAt <= Date.now()) return null;
  const userId = await getCurrentUserId();
  if (userId !== expectedUserId || request.signal.aborted) return null;
  if (!userId) {
    const seen = Number(request.cookies.get(GUEST_COOKIE)?.value);
    return post.audience !== 'members' && !(seen >= post.revision) ? post : null;
  }
  if (post.audience === 'guests') return null;
  return await hasUnseenAnnouncement(userId, post.revision) ? post : null;
}

// authz: public
export async function POST(request: NextRequest): Promise<Response> {
  return runMutationRoute(request, {
    capability: 'announcements.visit',
    endpoint: visitAnnouncementEndpoint,
    authorize: allowAnonymous,
    parse: (incoming) => readJsonBody(incoming, visitSchema),
    handle: async (_, { userId }) => {
      const announcement = await forVisitor(request, userId);
      return apiResponse(visitAnnouncementEndpoint, 200, { announcement });
    },
  });
}
