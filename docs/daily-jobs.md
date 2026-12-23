# Daily jobs

Vercel starts three daily routes: the SDE check at 11:30 UTC, GSC at 11:32 and the batch at 11:36. The batch runs map purge, prices, industry indices, net worth, wormhole statics (Mondays) and housekeeping in that order. Vercel's Hobby plan delivers a daily cron at some point in the hour after its time, and has brought the batch as late as 12:28.

## Retry rules

Every job declares a `retry` policy in its `declaration.ts`. The type requires both halves.

- **`requests`** repeats single requests while the job runs. The gate gives the job a `retry` budget with a cap on repeats and a time limit. Each request may be repeated once, so an outage ends the run after two timeouts instead of multiplying them. A job that makes no such request says so.
- **`laterToday`** repeats the whole job. `recover` hands it to the shared recovery route and states the job's own schedule and the longest a normal run takes. `self` is for a job that keeps its own record, which today is only the SDE.

[registry.test.ts](../src/app/api/cron/registry.test.ts) fails when a declared job is missing from the recovery list, or when its schedule differs from `vercel.json`.

## Recovery

`GET /api/cron/recover` is asked for at 11:45, 12:15, 13:15 and 15:15 UTC. It reads `job_runs`, which holds the latest run of each job, and walks the jobs in their usual order.

| Record today | What a delivery does |
| --- | --- |
| Complete | Nothing |
| Failed, and a repeat can help | Runs it again, unless it failed within the last 10 minutes |
| Failed, and a repeat cannot help (access refused, a statement the database rejects) | Nothing. It needs attention |
| Started over 5 minutes ago with no result | Runs it again. The first run died |
| None | Runs it from an hour after its schedule, once Vercel can no longer deliver the first run |

Net worth needs that day's prices. When the price sweep fails, net worth is recorded as waiting. It runs in the same delivery that gets prices through.

A job starts only if the invocation has time left for it. Otherwise it stays owed to the next delivery. After the last one, the next attempt is tomorrow's ordinary run.

Recording never stops a job. If the start cannot be written, the job still runs and its end is recorded. A run that finishes after a newer one has started does not overwrite the newer record. Stored reasons come from `describeFailure`, which names the kind of failure and never copies an error message.

## When a job fails

A run fails when it throws or when part of its work does not finish: one GSC surface, one industry dataset, one map, one account, one housekeeping task, or an unreachable CCP manifest or statics feed. Whatever succeeded is kept. The run answers 500, its record holds the reason, and recovery treats it like any other failure.

The gate reports every failure through [failure-report.ts](../src/lib/failure-report.ts). That stores a `feature_failure` usage event with the job, step, service, kind of error, safe reason and attempts. The raw error goes only to the server log. The same failure within a minute is stored once per server instance, and the next row counts the repeats.

Discord (`DISCORD_ALERT_WEBHOOK_URL`) gets one message when nothing will retry the job today: it failed on the last delivery, that delivery had no time for it, or a repeat cannot help. A failure that recovery still owes sends nothing. If Vercel kills the run on the last delivery, no message is sent, but the dashboard shows the run stopped before it finished.

The admin health page lists every job with its latest state, its next try or last failure, and its failures in the chosen period. [daily-jobs.ts](../src/config/daily-jobs.ts) is that list. The registry test fails when it differs from the declarations.

## Checking a job

```sql
SELECT job, result, reason, attempts, trigger, started_at, last_success_at
FROM job_runs
ORDER BY job;
```

To run one job now, send its route the cron secret. That counts as an ordinary run.
