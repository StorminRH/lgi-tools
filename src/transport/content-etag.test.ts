import { expect, it } from 'vitest';
import { withContentEtag } from './content-etag';

it('tags equal bodies alike and changed ones apart, and leaves the body readable', async () => {
  const [first, same, changed] = await Promise.all(
    [{ id: 1 }, { id: 1 }, { id: 2 }].map((body) => withContentEtag(Response.json(body))),
  );
  expect(first?.headers.get('ETag')).toMatch(/^W\/"[\w-]{43}"$/);
  expect(same?.headers.get('ETag')).toBe(first?.headers.get('ETag'));
  expect(changed?.headers.get('ETag')).not.toBe(first?.headers.get('ETag'));
  expect(await first?.json()).toEqual({ id: 1 });
});
