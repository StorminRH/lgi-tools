import type { FailedOutcome } from '@/transport/failure-copy';
import type { IndustryProfileRow, updateIndustryProfileEndpoint } from './api-contract';
import type { ProfileFacility } from './profile-document';
import { overlayPending, type PendingEdit, saveFailureMessage } from './profile-view';

const SYSTEM_RECOVERY_TIMEOUT_MS = 8_000;

/** A call that answers with the account's rows; a failed one says nothing more to the queue. */
export type ProfilesResult = { ok: true; data: { profiles: IndustryProfileRow[] } } | { ok: false };

/** A save: the rows after it, or the failure itself, so the notice can say why. */
export type ProfileUpdateResult =
  | { ok: true; data: { profiles: IndustryProfileRow[] } }
  | FailedOutcome<typeof updateIndustryProfileEndpoint>;

export interface ProfileSyncState {
  profiles: IndustryProfileRow[] | null;
  listFailed: boolean;
}

export interface ProfileSync {
  refresh: () => Promise<void>;
  request: <T extends ProfilesResult>(call: () => Promise<T>) => Promise<T>;
  save: (id: string, edit: PendingEdit) => void;
}

function missingSystem(facility: ProfileFacility): facility is ProfileFacility & { systemId: number; system?: undefined } {
  return facility.systemId !== null && facility.system === undefined;
}

// A successful write can omit the system lookup. Carry over only public
// facts for the exact same system, never a facility's old assignment.
function withKnownSystems(previous: IndustryProfileRow[], next: IndustryProfileRow[]) {
  const systems = new Map<number, NonNullable<ProfileFacility['system']>>();
  for (const row of previous) {
    for (const { systemId, system } of row.document.facilities) {
      if (system && system.id === systemId) systems.set(systemId, system);
    }
  }
  return next.map(row => {
    const facilities = row.document.facilities.map(facility => {
      if (!missingSystem(facility)) return facility;
      const system = systems.get(facility.systemId);
      return system ? { ...facility, system } : facility;
    });
    return { ...row, document: { ...row.document, facilities } };
  });
}

export function createProfileSync(deps: {
  /** Rows already on screen from an earlier read, so edits work before the next one lands. */
  initial?: IndustryProfileRow[] | null;
  list: (signal?: AbortSignal) => Promise<ProfilesResult>;
  /** Other mounts for this account can replace the remembered list. */
  remembered?: () => IndustryProfileRow[] | null;
  update: (body: { id: string; expectedRevision: number } & PendingEdit) => Promise<ProfileUpdateResult>;
  publish: (state: ProfileSyncState) => void;
  notify: (message: string) => void;
  /** False after the account or active character owning this queue changes. */
  isCurrent?: () => boolean;
}): ProfileSync {
  const isCurrent = () => deps.isCurrent?.() ?? true;
  let rows: IndustryProfileRow[] | null = deps.initial ?? null;
  const pending = new Map<string, PendingEdit & { expectedRevision: number }>();
  let listFailed = false;
  let tail: Promise<void> = Promise.resolve();
  let recovery: AbortController | null = null;

  const emit = () =>
    isCurrent() && deps.publish({ profiles: rows === null ? null : overlayPending(rows, pending), listFailed });

  const enqueue = <T>(call: () => Promise<T>): Promise<T> => {
    const result = tail.then(call);
    tail = result.then(() => undefined, () => undefined);
    return result;
  };

  const cancelRecovery = () => {
    recovery?.abort();
    recovery = null;
  };

  const accept = (next: IndustryProfileRow[]) => {
    if (!isCurrent()) return;
    cancelRecovery();
    rows = next;
    for (const id of pending.keys()) {
      if (!next.some((row) => row.id === id)) pending.delete(id);
    }
    emit();
  };

  const read = async () => {
    if (!isCurrent()) return;
    cancelRecovery();
    // A read in flight is not a failure yet: the slot loads again until it settles.
    if (listFailed) {
      listFailed = false;
      emit();
    }
    const res = await deps.list();
    if (!isCurrent()) return;
    listFailed = !res.ok;
    if (res.ok) accept(res.data.profiles);
    else emit();
  };

  // Outside the mutation queue. A newer response supersedes this read,
  // and even a current recovery can supply only matching system facts.
  const recoverSystems = async (saved: IndustryProfileRow[], held: IndustryProfileRow[]) => {
    const remembered = deps.remembered?.();
    const controller = new AbortController();
    recovery = controller;
    const timer = setTimeout(() => controller.abort(), SYSTEM_RECOVERY_TIMEOUT_MS);
    const result = await deps.list(controller.signal).catch(() => null).finally(() => clearTimeout(timer));
    if (recovery !== controller || !isCurrent() || remembered !== deps.remembered?.()) return;
    recovery = null;
    const facts = result?.ok && !controller.signal.aborted ? result.data.profiles : null;
    listFailed = facts === null;
    if (facts) rows = withKnownSystems([...held, ...facts], saved);
    emit();
  };

  const acceptWrite = (next: IndustryProfileRow[]) => {
    if (!next.some(row => row.document.facilities.some(missingSystem))) return accept(next);
    const held = withKnownSystems(rows ?? [], next);
    accept(held);
    void recoverSystems(next, held);
  };

  return {
    refresh: () => enqueue(read),
    request: (call) => enqueue(async () => {
      if (!isCurrent()) throw new Error('Profile session changed');
      const res = await call();
      if (!isCurrent()) throw new Error('Profile session changed');
      if (res.ok) acceptWrite(res.data.profiles);
      return res;
    }),
    save: (id, edit) => {
      if (!isCurrent()) return;
      const row = rows?.find((r) => r.id === id);
      if (row === undefined) return;
      pending.set(id, { ...edit, expectedRevision: pending.get(id)?.expectedRevision ?? row.revision });
      emit();
      void enqueue(async () => {
        if (!isCurrent()) return;
        const next = pending.get(id);
        if (next === undefined) return;
        const res = await deps.update({ id, ...next });
        if (!isCurrent()) return;
        if (!res.ok) {
          pending.delete(id);
          deps.notify(saveFailureMessage(res));
          await read();
          return;
        }
        if (pending.get(id) === next) pending.delete(id);
        else {
          const queued = pending.get(id);
          if (queued?.expectedRevision === next.expectedRevision) queued.expectedRevision += 1;
        }
        acceptWrite(res.data.profiles);
      });
    },
  };
}
