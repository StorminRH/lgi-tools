import { createHash } from 'node:crypto';

/**
 * Tags a response with a hash of its body, so a repeat visit revalidates it
 * with a 304. Vercel compares the tag at the CDN, but adds none of its own to
 * the larger cached JSON responses, which were sent whole every time.
 */
export async function withContentEtag(response: Response): Promise<Response> {
  const hash = createHash('sha256').update(await response.clone().text()).digest('base64url');
  response.headers.set('ETag', `W/"${hash}"`);
  return response;
}
