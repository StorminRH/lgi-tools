import 'server-only';

import { auth } from '@/composition/auth';
import { expireSessionCacheCookies } from '@/platform/auth/session-cache-cookies';

/**
 * `response`, also telling this browser to drop its cached session, so its
 * next request reads the identity that was just changed. Other browsers keep
 * theirs until the cookie cache expires, five minutes at most.
 */
export async function expireCachedSession(request: Request, response: Response): Promise<Response> {
  const headers = new Headers(response.headers);
  for (const expired of expireSessionCacheCookies(await auth.$context, request.headers.get('cookie'))) {
    headers.append('set-cookie', expired);
  }
  return new Response(response.body, { status: response.status, headers });
}
