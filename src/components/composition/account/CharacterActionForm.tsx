'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ActionForm } from '@/components/ui/action-form';
import { toast } from '@/components/ui/toast';
import { switchCharacterEndpoint, unlinkCharacterEndpoint } from '@/platform/auth/api-contract';
import { authClient } from '@/platform/auth/auth-client';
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
            last_character: "You can't unlink your only character.",
            not_linked: "That character isn't linked to your account.",
            unlink_cleanup_failed: 'Character removed, but some cleanup failed.',
          },
        }));
      }
      // A response may be lost after the mutation commits. Reconcile both
      // the session used by the header and the page's linked characters.
      await refetch();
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
      disabledReason={disabled ? "You can't unlink your only character." : undefined}
      onSubmit={submit}
      className="whitespace-nowrap"
    >
      {unlink ? 'Unlink' : 'Make active'}
    </ActionForm>
  );
}
