# Daily jobs

Vercel starts three daily routes: the SDE check at 11:30 UTC, GSC at 11:32 and the batch at 11:36. The batch runs map purge, prices, industry indices, net worth, wormhole statics (Mondays) and housekeeping in that order. Vercel's Hobby plan delivers a daily cron at some point in the hour after its time, and has brought the batch as late as 12:28.

## Retry rules

Every job declares a `retry` policy in its `declaration.ts`. The type requires both halves.

- **`requests`** repeats single requests while the job runs. The gate gives the job a `retry` budget with a cap on repeats and a time limit. Each request may be repeated once, so an outage ends the run after two timeouts instead of multiplying them. A job that makes no such request says so.
- **`laterToday`** repeats the whole job. `recover` hands it to the shared recovery route and states the job's own schedule and the longest a normal run takes. `self` is for a job that keeps its own record, which today is only the SDE.

[registry.test.ts](../src/app/api/cron/registry.test.ts) fails when a declared job is missing from the recovery list, or when its schedule differs from `vercel.json`.

## Recovery

`GET /api/cron/recover` is asked for at 11:45, 12:15, 13:15 and 15:15 UTC. It reads `job_runs`, which holds the latest run of each job, and walks the jobs in their usual order, with GSC last because it is the slowest and nothing waits for it.

| Record today | What a delivery does |
| --- | --- |
| Complete | Nothing |
| Failed, and a repeat can help | Runs it again, unless it ended within the last 10 minutes |
| Failed, and a repeat cannot help (access refused, a statement the database rejects) | Nothing. It needs attention |
| Started over 5 minutes ago with no result | Runs it again at once. The first run died |
| None | Waits an hour for delivery. For a batch job it also allows five minutes for a late batch to reach that step. |

Net worth needs that day's prices. When the price sweep fails, net worth is recorded as waiting. It runs in the same delivery that gets prices through, without a wait. It takes only the accounts not yet done since the day's price sweep, so a repeat goes on where the last run stopped.

A job starts only if the invocation has time left for it. Otherwise it stays owed to the next delivery. After the last one, the next attempt is the job's next ordinary run. Vercel can also deliver early within the hour, so a run from 15:00 on counts as the last one, and a second delivery after it owes that job nothing.

Two runs never do the same work. A start claims the job's record, and a run that finds another going skips the job, which does not count as success for a job that needs it. A recovery run claims only the record it was planned from, so it cannot repeat a job that has finished since. It leaves a waiting job alone while another delivery is running the job it needs, and only one delivery can give up on a job and alert.

Each start has a unique claim ID. Retrying the database write reuses that ID, while two deliveries in the same millisecond have different IDs.

Recording never stops a job. If the start cannot be written, the job still runs and its end is recorded. A run that finishes after a newer one has started does not overwrite the newer record. Stored reasons come from `describeFailure`, which names the kind of failure and never copies an error message.

## When a job fails

A run fails when it throws or when part of its work does not finish: one GSC surface, one industry dataset, a map or an account it failed on or had no time for, one housekeeping task, or an unreachable CCP manifest or statics feed. Whatever succeeded is kept. GSC starts nothing new after 150 seconds, saves each batch of inspected URLs as it goes, and leaves the rest to the next run. The run answers 500, its record holds the reason, and recovery treats it like any other failure.

The gate reports every failure through [failure-report.ts](../src/lib/failure-report.ts). That stores a `job_failure` usage event with the job, step, service, kind of error, safe reason and attempts. The raw error goes only to the server log. The same failure within a minute is stored once per server instance. The repeats are stored as one row, with the time and details of the last of them, when that failure next happens. A page view or an admin's own refresh that fails is stored under its own name, not the job's.

Discord (`DISCORD_ALERT_WEBHOOK_URL`) gets one message when nothing will retry the job today: it failed on the last delivery, that delivery had no time for it or found the job it needs still unfinished, or a repeat cannot help. A failure that recovery still owes sends nothing. If Vercel kills the run on the last delivery, no message is sent, but the dashboard shows the run stopped before it finished.

The admin health page lists every job with its latest state, its next try or last failure, and its failures in the chosen period. [daily-jobs.ts](../src/config/daily-jobs.ts) is that list. The registry test fails when it differs from the declarations.

## Convex jobs

Convex runs four jobs of its own on the map data: sync engine retention, map chain purge and map signature purge daily, and map ceiling collapse hourly. [convex-jobs.ts](../src/data/job-runs/convex-jobs.ts) lists them, and each one goes through the runner in [cronRuns.ts](../convex/cronRuns.ts).

The runner starts the job as a nested transaction. When the job throws, only the job's own writes are undone. The runner records the failure, then tries again after 5 minutes and after another 20. A job that has more to do schedules the runner again, so its next batch is covered too.

Convex sends each failure to `/api/internal/failure-report`, which stores it as the same `job_failure` event and sends the same Discord alert when the tries are used up. A job that stays broken alerts once a day. When the app or Discord does not take the alert, the job's next failure sends it again. One map or connection that fails inside a job is reported too, but does not fail the run. If the app cannot be reached, the failure is only in the Convex log and in the job's row in `cronRuns`.

The health page asks Convex for that table and lists these jobs below the Vercel ones. A new job must be added to the list, the runner and `convex/crons.ts`; types and [cronRuns.test.ts](../convex/cronRuns.test.ts) fail when one is missing.

## Checking a job

```sql
SELECT job, result, reason, attempts, trigger, started_at, last_success_at
FROM job_runs
ORDER BY job;
```

To run one job now, send its route the cron secret. That counts as an ordinary run.
