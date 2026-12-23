import { reportFailure } from './failure-report';

/**
 * Runs a side effect whose failure must not stop the caller. A rejection, or a
 * synchronous throw from `action`, is reported through `reportFailure` and the
 * call resolves.
 */
export async function bestEffort(
  scope: string,
  label: string,
  subject: string | null,
  action: () => Promise<unknown>,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    await reportFailure(scope, label, error, { subject });
  }
}
