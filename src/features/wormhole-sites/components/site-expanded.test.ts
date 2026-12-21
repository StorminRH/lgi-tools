import { expect, test, vi } from 'vitest';

const recordFeature = vi.hoisted(() => vi.fn());
vi.mock('@/components/telemetry/client', () => ({ recordFeature }));

import { recordSiteExpanded } from './site-expanded';

test('counts each mounted card once, whichever presentation opened it first', () => {
  const card = {} as Element;
  const other = {} as Element;

  recordSiteExpanded(card);
  recordSiteExpanded(card);
  recordSiteExpanded(other);

  expect(recordFeature.mock.calls).toEqual([['site_expanded'], ['site_expanded']]);
});
