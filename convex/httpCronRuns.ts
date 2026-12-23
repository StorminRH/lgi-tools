import type { PublicHttpAction } from 'convex/server';
import { convexJobRunsDoor } from '@/data/job-runs/convex-doors';
import { internal } from './_generated/api';
import { authorizedJsonAction } from './lib/httpAuth';

export const cronRuns: PublicHttpAction = authorizedJsonAction(convexJobRunsDoor.request, async (ctx) =>
  Response.json(await ctx.runQuery(internal.cronRuns.latest, {})));
