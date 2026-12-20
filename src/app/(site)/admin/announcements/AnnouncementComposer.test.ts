import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { AnnouncementComposer } from './AnnouncementComposer';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

test('the composer shows the live post and starts a blank, disabled 48-hour draft', () => {
  const current = {
    revision: 1, title: 'Live message', message: 'A site update', kind: 'update',
    audience: 'members', expiresAt: Date.UTC(2027, 0, 1),
  } as const;
  const html = renderToStaticMarkup(createElement(AnnouncementComposer, { initial: { current, revision: 1 } }));
  expect(html).toContain('Live message');
  expect(html).toContain('Withdraw');
  expect(html).toContain('48 hours');
  expect(html).toMatch(/<button[^>]*disabled[^>]*>Post announcement<\/button>/);
});
