'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ActionForm } from '@/components/ui/action-form';
import { CHARACTER_ACTION_MESSAGES } from '@/composition/auth-error';
import { toast } from '@/components/ui/toast';
import { switchCharacterEndpoint, unlinkCharacterEndpoint } from '@/platform/auth/api-contract';
import { authClient } from '@/platform/auth/auth-client';
import { renewReadIdentity } from '@/platform/auth/read-identity';
import { apiFetch } from '@/transport/api-client';
import { failureMessage } from '@/transport/failure-copy';

export function CharacterActionForm({
  action,
  characterId,
  disabled = false,
}: {
  action: 'switch' | 'unlink';
  characterId: number;
  disabled?: boolean;
}) {
  const router = useRouter();
  const { refetch } = authClient.useSession();
  const [busy, setBusy] = useState(false);
  const unlink = action === 'unlink';
  const endpoint = unlink ? unlinkCharacterEndpoint : switchCharacterEndpoint;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    try {
      const result = await apiFetch(endpoint, { body: { characterId } });
      if (!result.ok) {
        toast.error(failureMessage(result, {
          fallback: unlink ? 'Could not remove that character.' : 'Could not change your active character.',
          codes: {
            ...CHARACTER_ACTION_MESSAGES,
            unlink_cleanup_failed: 'Character removed, but some cleanup failed.',
          },
        }));
      }
      // A response may be lost after the mutation commits, leaving the old
      // session cookie. Read the stored session, then the linked characters.
      await refetch({ query: { disableCookieCache: true } });
      // Removing an inactive character leaves the identity equal, and its rows remembered.
      if (unlink) renewReadIdentity();
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <ActionForm
      action={endpoint.path}
      fields={{ characterId }}
      disabled={disabled || busy}
      disabledReason={disabled ? CHARACTER_ACTION_MESSAGES.last_character : undefined}
      onSubmit={submit}
      className="whitespace-nowrap"
    >
      {unlink ? 'Unlink' : 'Make active'}
    </ActionForm>
  );
}
