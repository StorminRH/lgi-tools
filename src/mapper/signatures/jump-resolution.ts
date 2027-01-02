import type { Id } from '@/data/convex/data-model';
import type { SystemIdentityReadout } from '@/data/eve-data/system-identity';
import type { SystemInfoLookup } from '@/data/eve-data/universe-assets-client';
import {
  isConnectionRemoved,
  hasAnswerablePrompt,
  matchesSignatureChoice,
} from '@/data/maps/connection-hallway';
import type {
  AwaitingJumpSummary,
  ConnectionDetail,
  UnresolvedHoleSummary,
} from '../chain/connection-detail';
import { destinationReadout } from './system-readout';

export interface JumpResolutionCandidate {
  readonly connectionId: Id<'mapConnections'>;
  readonly signatureId: string | null;
  readonly wormholeTypeCode: string | null;
  readonly isCurrent: boolean;
}

export interface JumpResolutionModel {
  readonly dismissalKey: string;
  readonly connectionId: Id<'mapConnections'>;
  readonly destination: SystemIdentityReadout;
  readonly candidates: readonly JumpResolutionCandidate[];
}

export function jumpAnswerTarget(
  candidate: JumpResolutionCandidate,
): Id<'mapConnections'> | null {
  return candidate.isCurrent ? null : candidate.connectionId;
}

export function hasPendingResolution(connection: ConnectionDetail | AwaitingJumpSummary): boolean {
  return (
    hasAnswerablePrompt(connection.resolution) &&
    !isConnectionRemoved(connection.tombstone)
  );
}

export function jumpResolutionCandidates(
  connection: ConnectionDetail | AwaitingJumpSummary,
  unresolvedHoles: readonly UnresolvedHoleSummary[],
): readonly JumpResolutionCandidate[] | null {
  const candidates: JumpResolutionCandidate[] = [];
  if (connection.resolution.kind === 'awaiting-signature') {
    for (const candidate of connection.resolution.candidates) {
      const hole = unresolvedHoles.find((row) =>
        row.fromSystemId === connection.fromSystemId
        && matchesSignatureChoice(candidate, row.connectionId, row.from.signatureId),
      );
      if (hole === undefined) continue;
      candidates.push({
        connectionId: hole.connectionId,
        signatureId: hole.from.signatureId,
        wormholeTypeCode: hole.from.typeCode,
        isCurrent: false,
      });
    }
    return candidates;
  }
  const candidateIds =
    connection.resolution.kind === 'pending'
      ? connection.resolution.candidateIds
      : [];
  for (const candidateId of candidateIds) {
    if (candidateId === connection.connectionId) {
      candidates.push({
        connectionId: candidateId,
        signatureId: connection.from.signatureId,
        wormholeTypeCode: connection.from.typeCode,
        isCurrent: true,
      });
      continue;
    }
    const hole = unresolvedHoles.find((row) => row.connectionId === candidateId);
    if (hole === undefined) return null;
    candidates.push({
      connectionId: hole.connectionId,
      signatureId: hole.from.signatureId,
      wormholeTypeCode: hole.from.typeCode,
      isCurrent: false,
    });
  }
  return candidates;
}

function ownPrompt(
  connection: ConnectionDetail | AwaitingJumpSummary,
  ownCharacterIds: ReadonlySet<number>,
) {
  const { connectionId, resolution } = connection;
  if (resolution.kind !== 'pending' && resolution.kind !== 'awaiting-signature') return null;
  if (!hasPendingResolution(connection) || !ownCharacterIds.has(resolution.characterId)) return null;
  const outboundAt = resolution.kind === 'awaiting-signature' ? resolution.lastOutboundAt : undefined;
  return {
    dismissalKey: outboundAt === undefined ? connectionId : `${connectionId}:${outboundAt}`,
    at: outboundAt ?? connection._creationTime,
  };
}

function jumpResolutionModel(
  dismissalKey: string,
  connection: ConnectionDetail | AwaitingJumpSummary,
  unresolvedHoles: readonly UnresolvedHoleSummary[],
  systemInfo: SystemInfoLookup | null,
): JumpResolutionModel | null {
  const candidates = jumpResolutionCandidates(connection, unresolvedHoles);
  const destination = destinationReadout(
    connection.resolution.kind === 'awaiting-signature'
      ? connection.resolution.destinationSystemId
      : connection.toSystemId,
    systemInfo,
  );
  const minimumChoices = connection.resolution.kind === 'awaiting-signature' ? 1 : 2;
  if (candidates === null || candidates.length < minimumChoices || destination === null) return null;
  return {
    connectionId: connection.connectionId,
    dismissalKey,
    destination,
    candidates,
  };
}

export function pendingJumpResolution(
  details: ReadonlyMap<Id<'mapConnections'>, ConnectionDetail>,
  unresolvedHoles: readonly UnresolvedHoleSummary[],
  dismissed: ReadonlySet<string>,
  systemInfo: SystemInfoLookup | null,
  ownCharacterIds: ReadonlySet<number>,
  awaitingJumps: readonly AwaitingJumpSummary[] = [],
): JumpResolutionModel | null {
  let newest: JumpResolutionModel | null = null;
  let newestAt = Number.NEGATIVE_INFINITY;
  for (const connection of [...details.values(), ...awaitingJumps]) {
    const prompt = ownPrompt(connection, ownCharacterIds);
    if (!prompt || prompt.at <= newestAt || dismissed.has(prompt.dismissalKey)) continue;
    const model = jumpResolutionModel(prompt.dismissalKey, connection, unresolvedHoles, systemInfo);
    if (model === null) continue;
    newestAt = prompt.at;
    newest = model;
  }
  return newest;
}

export function jumpCandidateLabel(candidate: JumpResolutionCandidate): string {
  const signature = candidate.signatureId ?? 'Unscanned';
  const code = candidate.wormholeTypeCode ?? 'Unidentified';
  return `${signature} · ${code}`;
}
