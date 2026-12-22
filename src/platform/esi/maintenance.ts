/**
 * The shared maintenance pause. Only `/status/` answers set or clear it
 * (data/eve-status), because the other routes fail and recover one by one
 * during an outage. The gate enforces it (dispatch).
 */
import { consultPreDispatch, getScoreboard, noteLocalPause } from './dispatch';
import { esiUrl } from './index';

/** Seconds left of the pause, or null while there is none or the shared state cannot be read. */
export async function esiPausedFor(): Promise<number | null> {
  const state = await consultPreDispatch(getScoreboard(), esiUrl('/status/'));
  return state?.pausedFor ?? null;
}

export async function setEsiPause(seconds: number | null): Promise<void> {
  noteLocalPause(seconds);
  try {
    await getScoreboard()?.setPause?.(seconds);
    // A read that began during the write saw the state before it, so take the pause again ahead of that read.
    noteLocalPause(seconds);
  } catch (error) {
    console.warn('[esi] scoreboard pause write failed', error);
  }
}

/** Whether this caller may check `/status/` now. Without shared state every caller may, as before. */
export async function claimStatusCheck(seconds: number): Promise<boolean> {
  try {
    return (await getScoreboard()?.claimStatusCheck?.(seconds)) ?? true;
  } catch (error) {
    console.warn('[esi] scoreboard status claim failed', error);
    return true;
  }
}
