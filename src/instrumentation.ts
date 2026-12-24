export async function register(): Promise<void> {
  // Next writes this value in at build time, and only where it is spelled out like this. A deployed
  // server has no such variable to look up, though `next dev` and `next start` both set one.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const node = await import('./instrumentation.node');
    node.registerNeonColdStartTelemetry();
    node.registerAfterResponseWork();
    node.registerFailureSink();
  }
}
