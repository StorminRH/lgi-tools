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

export function useAnnouncementEditor(initial: AnnouncementSlot) {
  const [{ current, revision }, setSlot] = useState(initial);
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
    if (!result.ok) {
      setError(result.kind === 'api' && result.status === 409
        ? 'The announcement changed. Reload this page to review the latest post.'
        : 'Could not confirm the change. Check your connection and try again.');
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
