import type { Instrumentation } from 'next';
import { readEnv } from '@/lib/env';

export async function register(): Promise<void> {
  if (readEnv('NEXT_RUNTIME') !== 'nodejs') return;
  const node = await import('./instrumentation.node');
  node.registerNeonColdStartTelemetry();
  node.registerAfterResponseWork();
  node.registerFailureSink();
}

/** Next has already logged the error. It never calls this for one a route caught. */
export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  if (readEnv('NEXT_RUNTIME') !== 'nodejs') return;
  const node = await import('./instrumentation.node');
  await node.recordUnhandledError(error, context);
};
