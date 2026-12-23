import { readEnv } from '@/lib/env';

export async function register(): Promise<void> {
  if (readEnv('NEXT_RUNTIME') !== 'nodejs') return;
  const node = await import('./instrumentation.node');
  node.registerNeonColdStartTelemetry();
  node.registerAfterResponseWork();
  node.registerFailureSink();
}
