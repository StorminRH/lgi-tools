import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

vi.mock('@/components/type-icon', () => ({
  TypeIcon: ({ mono }: { mono: string }) => createElement('i', { 'data-icon': mono }),
}));

import { industryJob } from '../__tests__/job-fixture';
import { JobsCard, JobsCardSkeleton } from './JobsCard';

const NOW = Date.UTC(2026, 8, 27, 14, 5);
const SYNCED_AT = NOW - 60_000;

function render(overrides: Partial<Parameters<typeof JobsCard>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(JobsCard, {
      avatar: createElement('img', { alt: '' }),
      title: 'Aurel Vantesse',
      data: {
        jobs: [industryJob({
          installer_id: 7,
          blueprint_type_id: 688,
          product_type_id: 638,
          runs: 2,
          start_date: new Date(NOW - 3_600_000).toISOString(),
          end_date: new Date(NOW + 3_600_000).toISOString(),
        })],
      },
      lastSyncedAt: SYNCED_AT,
      names: { '638': 'Raven' },
      now: NOW,
      loading: false,
      noDataText: 'Awaiting first sync.',
      emptyRowsText: 'No industry jobs running.',
      ...overrides,
    }),
  );
}

test('lists a board’s jobs under its owner, with the summary and sync time', () => {
  const html = render();
  expect(html).toContain('Aurel Vantesse');
  expect(html).toContain('1 job');
  expect(html).toContain('next done in');
  expect(html).toContain('As of');
  expect(html).toContain('Raven');
  expect(html).toContain('×2 · Manufacturing');

  const runner = render({ runnerFor: () => createElement('span', { 'data-runner': '' }, 'Hauler Alt') });
  expect(runner).toContain('data-runner');

  expect(render({ data: { jobs: [] } })).toContain('No industry jobs running.');
});

test('stands in for missing rows by load state, or lets the notice speak alone', () => {
  const loading = render({ data: null, loading: true });
  expect(loading).toContain('aria-label="Loading jobs"');
  expect(loading).not.toContain('Awaiting first sync.');

  const waiting = render({ data: null });
  expect(waiting).toContain('Awaiting first sync.');
  expect(waiting).not.toContain('As of');

  const noticeOnly = render({
    data: null,
    noDataText: undefined,
    notice: createElement('p', { 'data-notice': '' }, 'Role needed'),
  });
  expect(noticeOnly).toContain('data-notice');
  expect(noticeOnly).not.toContain('Industry jobs');

  expect(renderToStaticMarkup(createElement(JobsCardSkeleton))).toContain('aria-label="Loading jobs"');
});

test('large corporation boards retain a full summary while initially drawing 50 jobs', () => {
  const jobs = Array.from({ length: 150 }, (_, job_id) => industryJob({ job_id }));
  const runnerFor = vi.fn(() => 'Alt');
  const html = render({ data: { jobs }, runnerFor });
  expect(html).toContain('150 jobs');
  expect(html).toContain('Show all 150 jobs');
  expect(runnerFor).toHaveBeenCalledTimes(50);
});
