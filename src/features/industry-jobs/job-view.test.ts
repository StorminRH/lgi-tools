import { expect, test } from 'vitest';
import { industryJob } from './__tests__/job-fixture';
import {
  corpEntityIds,
  corpGroupState,
  jobRowFrameData,
  jobsCardModel,
  runnerName,
} from './job-view';

const NOW = Date.parse('2026-06-12T12:00:00Z');

test('job rows resolve the product or blueprint and show progress and time according to status', () => {
  const data = jobRowFrameData(industryJob({ end_date: '2026-06-12T13:00:00Z' }), { '587': 'Ishkur' }, NOW);
  expect(data.headlineName).toBe('Ishkur');
  expect(data.runs).toBe(10);
  expect(data.activityLabel).toBe('Manufacturing');
  expect(data.icon.typeId).toBe(587);
  expect(data.icon.variant).toBe('icon');
  expect(data.remainingLabel).toBe('done in 1h');
  expect(data.meta.label).toBe('Active');
  expect(data.showBar).toBe(true);

  expect(jobRowFrameData(industryJob({ activity_id: 9 }), {}, NOW).activityLabel).toBe('Reaction');

  const blueprint = jobRowFrameData(industryJob({ product_type_id: undefined }), {}, NOW);
  expect(blueprint.headlineName).toBe('Type 691');
  expect(blueprint.icon.typeId).toBe(691);
  expect(blueprint.icon.variant).toBe('bp');

  expect(jobRowFrameData(industryJob({ end_date: 'not-a-date' }), {}, NOW).remainingLabel).toBe('');
  expect(jobRowFrameData(industryJob({ status: 'ready' }), {}, NOW).showBar).toBe(false);
  const paused = jobRowFrameData(industryJob({ status: 'paused' }), {}, NOW);
  expect(paused.showBar).toBe(true);
  expect(paused.remainingLabel).toBe('');
  expect(paused.headlineName).toBe('Type 587');
});

test('a runner is named, or Character N, or Unknown pilot when the installer is absent', () => {
  expect(runnerName(42, { '42': 'Karaka' })).toBe('Karaka');
  expect(runnerName(42, {})).toBe('Character 42');
  expect(runnerName(undefined, {})).toBe('Unknown pilot');
});

test('a card model is inert before the first sync, summarizes a synced board, and marks a zero board empty', () => {
  expect(jobsCardModel(null, NOW)).toEqual({ isEmpty: false, subtitle: null, nextDoneMs: null });
  expect(jobsCardModel({ jobs: [industryJob({ end_date: '2026-06-12T13:00:00Z' })] }, NOW)).toEqual({
    isEmpty: false,
    subtitle: '1 job',
    nextDoneMs: 3_600_000,
  });
  const jobs = [industryJob({ status: 'ready' }), industryJob({ status: 'paused' }), industryJob({ status: 'paused' })];
  expect(jobsCardModel({ jobs }, NOW).subtitle).toBe('3 jobs · 1 ready · 2 paused');
  expect(jobsCardModel({ jobs: [] }, NOW).isEmpty).toBe(true);
});

test('corp entity ids collect corporation and installer ids once each', () => {
  const corps = [
    { corporationId: 5000, data: { jobs: [industryJob({ installer_id: 20 }), industryJob({ installer_id: 10 }), industryJob({ installer_id: 20 })] } },
    { corporationId: 6000, data: null },
  ];
  expect(corpEntityIds(corps)).toEqual([5000, 20, 10, 6000]);
});

test('a corporation group is needs-role, sync-error, empty or rows', () => {
  expect(corpGroupState({ syncError: 'needs_role', data: null })).toBe('needs-role');
  expect(corpGroupState({ syncError: null, data: null })).toBe('sync-error');
  expect(corpGroupState({ syncError: null, data: { jobs: [] } })).toBe('empty');
  expect(corpGroupState({ syncError: null, data: { jobs: [industryJob()] } })).toBe('rows');
});
