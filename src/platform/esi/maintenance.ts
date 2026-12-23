/**
 * The shared maintenance pause. Only `/status/` answers set or clear it
 * (data/eve-status), because the other routes fail and recover one by one
 * during an outage. The gate enforces it (dispatch).
 */
import { consultPreDispatch, getScoreboard, noteLocalPause } from './dispatch';
import { esiUrl } from './index';
import { reportFailure } from '@/lib/failure-report';

/** Seconds left of the pause, or null while there is none or the shared state cannot be read. */
export async function esiPausedFor(): Promise<number | null> {
  const state = await consultPreDispatch(getScoreboard(), esiUrl('/status/'));
  return state?.pausedFor ?? null;
}

/** Sets or ends the pause, unless a check made after `observedAt` has already done so. */
export async function setEsiPause(seconds: number | null, observedAt: number = Date.now()): Promise<void> {
  let applied = true;
  try {
    applied = (await getScoreboard()?.setPause?.(seconds, observedAt)) ?? true;
  } catch (error) {
    await reportFailure('esi', 'scoreboard pause write', error);
  }
  // After the write, since a read that began during it saw the state before.
  if (applied) noteLocalPause(seconds, observedAt);
}

/** Whether this caller may check `/status/` now. Without shared state every caller may, as before. */
export async function claimStatusCheck(seconds: number): Promise<boolean> {
  try {
    return (await getScoreboard()?.claimStatusCheck?.(seconds)) ?? true;
  } catch (error) {
    await reportFailure('esi', 'scoreboard status claim', error);
    return true;
  }
}
