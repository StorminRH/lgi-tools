'use client';

import { Button } from '@/components/ui/button';
import { CloseIcon } from '@/components/ui/icons';
import { MapPromptCard } from '../map-prompt-card';
import {
  jumpCandidateLabel,
  type JumpResolutionCandidate,
  type JumpResolutionModel,
} from './jump-resolution';

export interface SignatureJumpPromptProps {
  readonly resolution: JumpResolutionModel;
  readonly onPick: (candidate: JumpResolutionCandidate) => void;
  readonly onDismiss: (connectionId: string) => void;
}

export function SignatureJumpPrompt({
  resolution,
  onPick,
  onDismiss,
}: SignatureJumpPromptProps) {
  return (
    <MapPromptCard
      data-signature-jump-prompt
      ariaLabel="Choose the wormhole you took"
      body={
        <span className="flex items-start justify-between gap-2">
          <span>
            You jumped into{' '}
            <span data-identity-readout className={resolution.destination.tone}>
              {resolution.destination.label}
            </span>
            . Which wormhole did you take?
          </span>
          <Button
            variant="bare"
            aria-label="Close wormhole prompt"
            className="-my-1 -mr-1 size-6 shrink-0 cursor-pointer justify-center text-muted hover:text-name"
            onClick={() => onDismiss(resolution.connectionId)}
          >
            <CloseIcon size={14} />
          </Button>
        </span>
      }
    >
      <div className="flex flex-col gap-1">
        {resolution.candidates.map((candidate) => (
          <Button
            key={candidate.connectionId}
            variant="secondary"
            size="sm"
            data-signature-jump-candidate={candidate.connectionId}
            onClick={() => onPick(candidate)}
          >
            {jumpCandidateLabel(candidate)}
          </Button>
        ))}
      </div>
    </MapPromptCard>
  );
}
