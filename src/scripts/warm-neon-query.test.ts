import { expect, test, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import { warmNeon } from './warm-neon-query';

test('warmNeon retries a timed-out read under its own label, and rethrows once four attempts time out', async () => {
  vi.useFakeTimers();
  const warn = silenceConsolePrefixes('warn', ['[warm-neon] ']);
  try {
    const timeout = new DOMException('signal timed out', 'TimeoutError');
    const recovering = vi.fn().mockRejectedValueOnce(timeout).mockResolvedValueOnce([{ ok: 1 }]);
    const recovered = warmNeon(recovering);
    await vi.runAllTimersAsync();
    await recovered;
    expect(recovering).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^\[warm-neon\] attempt 1\/4 failed/));

    warn.mockClear();
    const stuck = vi.fn().mockRejectedValue(timeout);
    const exhausted = expect(warmNeon(stuck)).rejects.toBe(timeout);
    await vi.runAllTimersAsync();
    await exhausted;
    expect(stuck).toHaveBeenCalledTimes(4);
    expect(warn).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
    warn.mockRestore();
  }
});
