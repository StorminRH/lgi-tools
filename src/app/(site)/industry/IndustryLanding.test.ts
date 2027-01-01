import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';
import { IndustryLanding } from './IndustryLanding';

const mocks = vi.hoisted(() => ({
  corp: vi.fn(() => ({ corporations: [], loading: true, failed: false })),
  workspace: vi.fn(() => null),
}));
vi.mock('@/features/industry-jobs/use-jobs-live', () => ({
  useJobsLive: () => ({ jobsByCharacter: new Map(), loading: false, failed: false }),
}));
vi.mock('@/features/industry-jobs/use-corp-jobs-live', () => ({ useCorpJobsLive: mocks.corp }));
vi.mock('@/components/composition/industry-workspace/ProfileWorkspace', () => ({ ProfileWorkspace: mocks.workspace }));

beforeEach(() => { vi.clearAllMocks(); });

function renderLanding(corpEligibleCharacterIds: number[] | null) {
  renderToStaticMarkup(createElement(IndustryLanding, {
    characterIds: [], corpEligibleCharacterIds, skillEligibleCharacterIds: [], hulls: [],
  }));
}

test('a confirmed empty corporation roster skips the feed and allows personal slot counts', () => {
  renderLanding([]);
  expect(mocks.corp).not.toHaveBeenCalled();
  expect(mocks.workspace).toHaveBeenCalledWith(expect.objectContaining({
    corpEligible: false, corp: { corporations: [], loading: false, failed: false },
  }), undefined);
});

test.each([{ ids: [7] }, { ids: null }])('slot usage waits for the corporation feed with eligibility $ids', ({ ids }) => {
  renderLanding(ids);
  expect(mocks.corp).toHaveBeenCalledExactlyOnceWith(ids);
  expect(mocks.workspace).toHaveBeenCalledWith(expect.objectContaining({
    corpEligible: true, corp: { corporations: [], loading: true, failed: false },
  }), undefined);
});
