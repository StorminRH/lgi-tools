import { expect, test } from 'vitest';
import { clientErrorLine, deriveBudgetCard, derivePressureLines } from './esi-view';

const quiet = {
  esiSuccess: 0.995,
  budgetExhaustions: 0,
  fallback: { esi: 200, fallback: 0, perDay: [] },
  degradation: [],
  clientErrors: { errors: 0, calls: 500, rate: 0, groups: [] },
};

test('budget card fills the gauge from the effective remaining budget, lists its readings, clamps, and empties when the scoreboard is down', () => {
  expect(
    deriveBudgetCard({ effectiveRemaining: 87, selfCount: 3, echo: 90, source: 'shared' }),
  ).toMatchObject({ level: 'green', note: 'floor 20 · live', remaining: '87', ceiling: 100, pct: 87 });

  const shared = deriveBudgetCard({ effectiveRemaining: 1_250, selfCount: 1_204, echo: 90, source: 'shared' });
  expect(shared.figures).toEqual([
    { label: 'Observed HTTP errors', value: '1,204', note: '4xx/5xx · last 2 min' },
    { label: 'Lowest recent ESI allowance', value: '90', note: 'ESI response header' },
    { label: 'Scoreboard source', value: 'shared', note: 'Upstash Redis' },
  ]);

  const local = deriveBudgetCard({ effectiveRemaining: 19, selfCount: 12, echo: null, source: 'process-local' });
  expect(local.level).toBe('red');
  expect(local.figures.map((row) => [row.value, row.note])).toEqual([
    ['12', '4xx/5xx · last 2 min'],
    ['—', 'not observed'],
    ['process-local', 'development fallback'],
  ]);

  expect(
    deriveBudgetCard({ effectiveRemaining: -4, selfCount: 104, echo: null, source: 'shared' }).pct,
  ).toBe(0);

  expect(deriveBudgetCard(null)).toMatchObject({
    level: 'red',
    note: 'scoreboard unavailable · dispatch paused',
    remaining: '—',
    pct: 0,
    figures: [],
  });
});

test('pressure lines are green on a quiet period, flag budget pressure, fallback and degradation, and show no data before any price refresh', () => {
  const calm = derivePressureLines(quiet);
  expect(calm.map((line) => line.level)).toEqual(['green', 'green', 'green', 'green', 'green']);
  expect(calm[1]).toMatchObject({ id: 'esi-4xx', value: '0.0%', note: '0 of 500 calls' });
  expect(calm[3]).toMatchObject({ value: '0%', note: '0 of 200 priced items' });
  // Counts with nothing to add carry no note at all, not an empty one.
  expect(calm.filter((line) => line.note === undefined).map((line) => line.id)).toEqual([
    'exhaustions',
    'degradation',
  ]);

  const pressed = derivePressureLines({
    esiSuccess: 0.9,
    budgetExhaustions: 3,
    fallback: { esi: 40, fallback: 60, perDay: [] },
    degradation: [
      { caller: 'prices', count: 4 },
      { caller: 'history', count: 1 },
    ],
    clientErrors: {
      errors: 3,
      calls: 100,
      rate: 0.03,
      groups: [{ feature: 'maps', operation: 'search-characters', errors: 3, calls: 40, lastSeen: new Date() }],
    },
  });
  expect(pressed.map((line) => [line.value, line.level])).toEqual([
    ['90.0%', 'amber'],
    ['3.0%', 'amber'],
    ['3', 'amber'],
    ['60%', 'red'],
    ['5', 'amber'],
  ]);
  expect(pressed[1]!.note).toBe('3 of 100 calls · most from maps · search-characters');
  expect(pressed[4]!.note).toBe('prices 4 · history 1');
  expect(pressed[0]!.note).toBe('— operations · target ≥ 95%');

  const idle = derivePressureLines({ ...quiet, esiSuccess: null, fallback: { esi: 0, fallback: 0, perDay: [] } });
  expect(idle[0]).toMatchObject({ value: 'no data', level: 'neutral' });
  expect(idle[3]).toMatchObject({ value: 'no data', level: 'neutral' });
});

test('client error line goes red past the fail share and neutral with no recorded calls', () => {
  const summary = (errors: number, calls: number) => ({
    errors,
    calls,
    rate: calls > 0 ? errors / calls : null,
    groups: [],
  });

  expect(clientErrorLine(summary(6, 100))).toMatchObject({ value: '6.0%', level: 'red' });
  expect(clientErrorLine(summary(1, 100))).toMatchObject({ value: '1.0%', level: 'green' });
  expect(clientErrorLine(summary(1, 5_000))).toMatchObject({ value: '<0.1%', level: 'green' });
  expect(clientErrorLine(summary(30, 200))).toMatchObject({ value: '15%', level: 'red' });
  expect(clientErrorLine(summary(0, 0))).toMatchObject({ value: '—', level: 'neutral', note: '0 of 0 calls' });
});
