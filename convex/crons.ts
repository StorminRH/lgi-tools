import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

// Every job goes through cronRuns.run, which retries it and records why it failed.
crons.interval('sync engine retention', { hours: 24 }, internal.cronRuns.run, { job: 'convex:sync-engine-retention' });
crons.interval('map chain purge', { hours: 24 }, internal.cronRuns.run, { job: 'convex:map-chain-purge' });
crons.interval('map signature purge', { hours: 24 }, internal.cronRuns.run, { job: 'convex:map-signature-purge' });
crons.interval('map ceiling collapse', { hours: 1 }, internal.cronRuns.run, { job: 'convex:map-ceiling-collapse' });

export default crons;
