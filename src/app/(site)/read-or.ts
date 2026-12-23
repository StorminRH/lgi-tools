import { unstable_rethrow } from 'next/navigation';
import { reportFailure } from '@/lib/failure-report';

/**
 * Runs a server read that may degrade: Next's redirect, notFound and dynamic
 * bail-out signals still escape, and any other failure is reported as
 * `[scope] step failed` and replaced by `fallback`.
 */
export async function readOr<T, F>(scope: string, step: string, load: () => Promise<T>, fallback: F): Promise<T | F> {
  try {
    return await load();
  } catch (err) {
    unstable_rethrow(err);
    await reportFailure(scope, step, err);
    return fallback;
  }
}
