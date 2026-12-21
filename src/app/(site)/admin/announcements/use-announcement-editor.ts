import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from '@/components/ui/toast';
import { useConfirmGate } from '@/components/ui/use-confirm-gate';
import {
  editAnnouncementEndpoint,
  type AnnouncementEdit,
  type AnnouncementSlot,
} from '@/data/announcements/api-contract';
import { onAnnouncementExpiry } from '@/data/announcements/expiry';
import { apiFetch } from '@/transport/api-client';

const CONFLICT = 'The announcement changed. Review the live post, then post again.';

export function useAnnouncementEditor(initial: AnnouncementSlot) {
  const router = useRouter();
  // A refresh after a conflict renders a new live slot. Adopt it during render
  // so the draft, held by the composer, stays while the revision moves on.
  const [shown, setShown] = useState(initial);
  const [slot, setSlot] = useState(initial);
  if (shown !== initial) {
    setShown(initial);
    setSlot(initial);
  }
  const { current, revision } = shown === initial ? slot : initial;
  const gate = useConfirmGate<AnnouncementEdit>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!current) return;
    return onAnnouncementExpiry(current.expiresAt, () => setSlot({ current: null, revision }));
  }, [current, revision]);

  async function save() {
    const body = gate.target;
    if (!body) return false;
    const result = await gate.run(() => apiFetch(editAnnouncementEndpoint, { body }), (response) => !response.ok);
    if (!result.ok && result.kind === 'api' && result.status === 409) {
      gate.cancel();
      router.refresh();
      toast.error(CONFLICT);
      return false;
    }
    if (!result.ok) {
      setError('Could not confirm the change. Check your connection and try again.');
      return false;
    }
    const posted = body.action === 'publish';
    setSlot({ current: posted ? result.data : null, revision: result.data.revision });
    gate.reset();
    toast.success(posted ? 'Announcement posted' : 'Announcement withdrawn');
    return posted;
  }
  return { gate, current, revision, save, error: gate.errored ? error : undefined };
}
