import { expect, it, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';

vi.mock('@/db', () => ({ db: {} }));
vi.mock('./log', () => ({ logUsageEvent: () => Promise.reject(new Error('offline')) }));

import { createFailureSink } from './feature-failures';

it('logs a failed write without reporting it again', async () => {
  const errors = silenceConsolePrefixes('error', ['[failure-report] write failed']);
  await expect(createFailureSink()({
    scope: 'cron:prices', step: 'run', service: null, errorClass: 'TimeoutError',
    reason: 'A request timed out', retryable: true, attempts: 2,
  })).resolves.toBeUndefined();
  expect(errors).toHaveBeenCalledExactlyOnceWith('[failure-report] write failed', expect.any(Error));
  errors.mockRestore();
});
