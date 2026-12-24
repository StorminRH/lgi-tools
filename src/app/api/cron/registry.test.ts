import { GSC_SYNC_LIMIT_MS } from '@/data/gsc/constants';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CronWakeClass } from '@/composition/pipelines/cron-gate';
import { DAILY_JOBS } from '@/config/daily-jobs';
import { RECOVERY_SLOTS, RUN_LIMIT_MS } from '@/lib/recovery-schedule';
import { filesMatching, listSourceFiles } from '@/lib/__tests__/source-scan';
import { dailyBatchJobs } from './daily-batch/jobs';
import { recoverSdeDeclaration } from './recover/declaration';
import { recoverableJobs } from './recover/jobs';
import { maxDuration as recoveryBudget } from './recover/route';
import { refreshGscDeclaration } from './refresh-gsc/declaration';
import { refreshPricesDeclaration } from './refresh-prices/declaration';
import { refreshSdeDeclaration } from './refresh-sde/declaration';

type CronSpec = {
  path: string;
  schedule: string;
};

type CronRegistryEntry =
  | { declaration: { wakeClass: CronWakeClass } }
  | { justification: string };

const cronRegistry = {
  '/api/cron/daily-batch': {
    justification:
      'Runs the purge-maps, prices, industry-indices, net worth revalue, Monday wh-statics, and housekeeping batch declarations in order.',
  },
  '/api/cron/refresh-gsc': { declaration: refreshGscDeclaration },
  '/api/cron/refresh-sde': { declaration: refreshSdeDeclaration },
  '/api/cron/recover': { declaration: recoverSdeDeclaration },
} satisfies Record<string, CronRegistryEntry>;

const vercelConfig = JSON.parse(
  readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8'),
) as { crons: CronSpec[] };

function isSubDaily(schedule: string): boolean {
  const fields = schedule.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(`Expected a five-field cron schedule: ${schedule}`);
  }
  const fixedField = /^\d+$/;
  return (
    !fixedField.test(fields[0] ?? '') ||
    !fixedField.test(fields[1] ?? '')
  );
}

function scheduleFindings(
  crons: CronSpec[],
  registry: Record<string, CronRegistryEntry>,
): string[] {
  const findings: string[] = [];
  for (const cron of crons) {
    const entry = registry[cron.path];
    if (!entry) {
      findings.push(`${cron.path}: missing declaration or justification`);
      continue;
    }
    if (
      isSubDaily(cron.schedule)
      && 'declaration' in entry
      && entry.declaration.wakeClass !== 'idle-silent'
    ) {
      findings.push(
        `${cron.path}: sub-daily schedule requires idle-silent, got ${entry.declaration.wakeClass}`,
      );
    }
  }
  return findings;
}

/** Minutes past midnight UTC for a fixed daily schedule; throws for anything else. */
function dailyMinuteOf(schedule: string): number {
  const [minute, hour] = schedule.trim().split(/\s+/);
  if (isSubDaily(schedule) || !minute || !hour) {
    throw new Error(`Expected a fixed daily cron schedule: ${schedule}`);
  }
  return Number(hour) * 60 + Number(minute);
}

function scheduleOf(path: string): string {
  const cron = vercelConfig.crons.find((entry) => entry.path === path);
  if (!cron) throw new Error(`No Vercel cron for ${path}`);
  return cron.schedule;
}

/** CCP's published daily downtime ends at 11:30 UTC (starts 11:00, ESI off from ~10:55). */
const DOWNTIME_END_MINUTE = 11 * 60 + 30;

describe('cron schedule registry', () => {
  it('keeps the daily check, GSC and batch separate from the four recovery windows', () => {
    expect(scheduleOf('/api/cron/refresh-sde')).toBe('30 11 * * *');
    expect(scheduleOf('/api/cron/refresh-gsc')).toBe('32 11 * * *');
    expect(scheduleOf('/api/cron/daily-batch')).toBe('36 11 * * *');
    const recovery = vercelConfig.crons.filter(cron => cron.path === '/api/cron/recover');
    expect(recovery.map(cron => cron.schedule)).toEqual(['45 11 * * *', '15 12 * * *', '15 13 * * *', '15 15 * * *']);
    expect(RECOVERY_SLOTS.map(slot => slot.split(':').reverse().join(' ') + ' * * *')).toEqual(recovery.map(cron => cron.schedule));
    expect(recoveryBudget * 1000).toBe(RUN_LIMIT_MS);
  });

  it('fires the SDE refresh once downtime ends and before the daily batch', () => {
    const sdeMinute = dailyMinuteOf(scheduleOf('/api/cron/refresh-sde'));
    const batchMinute = dailyMinuteOf(scheduleOf('/api/cron/daily-batch'));
    expect(sdeMinute).toBeGreaterThanOrEqual(DOWNTIME_END_MINUTE);
    expect(sdeMinute).toBeLessThan(batchMinute);
  });

  it('spaces the jobs within one Neon wake and keeps bulk ESI traffic off the half hour', () => {
    const sdeMinute = dailyMinuteOf(scheduleOf('/api/cron/refresh-sde'));
    const gscMinute = dailyMinuteOf(scheduleOf('/api/cron/refresh-gsc'));
    const batchMinute = dailyMinuteOf(scheduleOf('/api/cron/daily-batch'));
    expect(gscMinute - sdeMinute).toBe(2);
    expect(batchMinute - gscMinute).toBe(4);
    expect(batchMinute % 30).not.toBe(0);
  });

  it('rejects a sub-daily schedule as a daily minute', () => {
    expect(() => dailyMinuteOf('*/15 11 * * *')).toThrow('fixed daily cron schedule');
  });

  it('maps every live Vercel cron and satisfies the wake-class gate', () => {
    expect(new Set(Object.keys(cronRegistry))).toEqual(
      new Set(vercelConfig.crons.map((cron) => cron.path)),
    );
    expect(scheduleFindings(vercelConfig.crons, cronRegistry)).toEqual([]);
  });

  it('flags a seeded sub-daily cron with no registry entry', () => {
    expect(
      scheduleFindings(
        [{ path: '/api/cron/unmapped', schedule: '*/15 * * * *' }],
        {},
      ),
    ).toEqual([
      '/api/cron/unmapped: missing declaration or justification',
    ]);
  });

  it('flags a seeded sub-daily cron declared as batch', () => {
    const path = '/api/cron/batch-too-fast';
    expect(
      scheduleFindings(
        [{ path, schedule: '0 */2 * * *' }],
        {
          [path]: { declaration: refreshPricesDeclaration },
        },
      ),
    ).toEqual([
      `${path}: sub-daily schedule requires idle-silent, got batch`,
    ]);
  });

  it('flags a minute-repeating cron even when its hour is fixed', () => {
    const path = '/api/cron/repeating-within-one-hour';
    expect(
      scheduleFindings(
        [{ path, schedule: '*/15 11 * * *' }],
        {
          [path]: { declaration: refreshPricesDeclaration },
        },
      ),
    ).toEqual([
      `${path}: sub-daily schedule requires idle-silent, got batch`,
    ]);
  });
});

describe('job retry registry', () => {
  const clockOf = (path: string) => {
    const minute = dailyMinuteOf(scheduleOf(path));
    return `${Math.floor(minute / 60)}:${minute % 60}`;
  };
  const batch = new Set(dailyBatchJobs.map((job) => job.name));
  const routeOf = (name: string) => {
    if (batch.has(name)) return '/api/cron/daily-batch';
    return name === 'cron:sde' ? '/api/cron/refresh-sde' : '/api/cron/refresh-gsc';
  };

  const declared = filesMatching(
    listSourceFiles({ roots: ['src/app/api/cron'], extensions: ['.ts'], skipSuffixes: ['.test.ts'] }),
    /^\s+name: 'cron:[\w-]+',$/m,
  );

  it('covers every declared job, so a new one cannot skip recovery', () => {
    expect(new Set(recoverableJobs.map((job) => job.name)).size).toBe(recoverableJobs.length);
    expect(recoverableJobs).toHaveLength(declared.length);
  });

  it("plans each job from its own route's schedule and fits it in one invocation", () => {
    for (const { name, laterToday } of recoverableJobs) {
      expect(laterToday.primary, name).toBe(clockOf(routeOf(name)));
      if (laterToday.mode === 'self') {
        expect(laterToday.justification.length, name).toBeGreaterThan(20);
        continue;
      }
      expect(laterToday.needsSeconds * 1000, name).toBeLessThan(RUN_LIMIT_MS);
    }
  });

  it('lists every job on the dashboard with the action, schedule and due days it declares', () => {
    const actions = declared.map((file) => {
      const source = readFileSync(file, 'utf8');
      return [/name: '(cron:[\w-]+)'/.exec(source)?.[1], /action: '(cron_\w+)'/.exec(source)?.[1]];
    });
    expect(Object.fromEntries(actions)).toEqual(Object.fromEntries(DAILY_JOBS.map((job) => [job.name, job.action])));

    const week = Array.from({ length: 7 }, (_, day) => new Date(Date.UTC(2026, 11, 20 + day, 12)));
    expect(new Set(DAILY_JOBS.map((job) => job.name))).toEqual(new Set(recoverableJobs.map((job) => job.name)));
    for (const { name, laterToday, due } of recoverableJobs) {
      const listed: { primary?: string; weekday?: number } = DAILY_JOBS.find((job) => job.name === name) ?? {};
      expect(listed.primary, name).toBe(laterToday.primary);
      const dueDays = week.filter(due).map((day) => day.getUTCDay());
      expect(dueDays, name).toEqual(listed.weekday === undefined ? [0, 1, 2, 3, 4, 5, 6] : [listed.weekday]);
    }
  });

  it('recovers GSC after every other job, with time for all it can take', () => {
    const gsc = recoverableJobs.at(-1);
    expect(gsc?.name).toBe('cron:gsc');
    const { laterToday } = gsc!;
    expect(laterToday.mode === 'recover' && laterToday.needsSeconds * 1000).toBeGreaterThanOrEqual(GSC_SYNC_LIMIT_MS + 20_000);
  });

  it('runs a job only after the one it needs', () => {
    const names = recoverableJobs.map((job) => job.name);
    for (const job of recoverableJobs) {
      if (job.requires) expect(names.indexOf(job.requires)).toBeLessThan(names.indexOf(job.name));
    }
    expect(recoverableJobs.find((job) => job.name === 'cron:net-worth')?.requires).toBe('cron:prices');
  });
});
