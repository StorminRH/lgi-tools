import { refreshServerStatusOnView } from '@/data/eve-status/refresh';
import { runAfterResponse } from '@/lib/after-response';
import type { RefreshState } from '@/lib/live-dataset';
import { esiPausedFor } from '@/platform/esi/maintenance';

/**
 * What a view says about a refresh that is due. While ESI is paused the view
 * starts none and answers `paused`, and asks for the status check that finds
 * out when ESI is back, since an open page renders no header to ask for it.
 */
export async function refreshStateOf(due: boolean): Promise<RefreshState> {
  if (!due || (await esiPausedFor()) === null) return due;
  runAfterResponse('eve-status', 'status refresh', refreshServerStatusOnView);
  return 'paused';
}

/** Runs a refresh a view scheduled without asking whether it was due, unless ESI is paused. */
export async function refreshUnlessPaused(refresh: () => Promise<unknown>): Promise<void> {
  if ((await esiPausedFor()) === null) await refresh();
}
