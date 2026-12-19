'use client';

import { useEffect, useState } from 'react';
import { announcementKinds, showAnnouncement } from '@/components/composition/AnnouncementToast';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { ReadoutLine } from '@/components/ui/readout';
import { SectionHeader } from '@/components/ui/section-header';
import { Select } from '@/components/ui/select';
import { toast } from '@/components/ui/toast';
import { useConfirmGate } from '@/components/ui/use-confirm-gate';
import {
  audienceSchema, editAnnouncementEndpoint, kindSchema, MAX_HOURS, MESSAGE_LIMIT,
  publishSchema, TITLE_LIMIT, type Announcement, type AnnouncementEdit, type AnnouncementSlot,
} from '@/data/announcements/api-contract';
import { onAnnouncementExpiry } from '@/data/announcements/expiry';
import { formatUtcMinute } from '@/lib/format/time';
import { apiFetch } from '@/transport/api-client';

const audiences = { everyone: 'Everyone', members: 'Signed-in users', guests: 'Guests' };
const audienceItems = audienceSchema.options.map((value) => ({ value, label: audiences[value] }));
const kindItems = kindSchema.options.map((value) => ({ value, label: announcementKinds[value].label }));
const durations = [
  { value: '6', label: '6 hours' },
  { value: '24', label: '24 hours' },
  { value: '48', label: '48 hours' },
  { value: '168', label: '7 days' },
  { value: 'custom', label: 'Custom' },
];
const PREVIEW = 'announcement-preview';

function LivePost({ post, withdraw }: { post: Announcement | null; withdraw: () => void }) {
  if (!post) return <EmptyState inset>No active announcement.</EmptyState>;
  return (
    <div className="flex flex-col gap-2">
      <ReadoutLine
        label={post.title}
        note={post.message}
        trailing={<Button size="sm" onClick={withdraw}>Withdraw</Button>}
      />
      <SectionHeader variant="sub" label={`${announcementKinds[post.kind].label} · ${audiences[post.audience]}`} hint={`Expires ${formatUtcMinute(post.expiresAt)}`} />
    </div>
  );
}

function useAnnouncementEditor(initial: AnnouncementSlot) {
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

function confirmation(edit: AnnouncementEdit | null) {
  if (edit?.action === 'publish') {
    return {
      title: 'Post announcement?',
      consequence: `“${edit.title}” will replace any active announcement for all audiences. Show to ${audiences[edit.audience].toLowerCase()} for ${edit.hours}h.`,
      confirmLabel: 'Post now',
    };
  }
  return {
    title: 'Withdraw announcement?',
    consequence: 'Visitors will stop receiving this announcement. Earlier posts will stay hidden.',
    confirmLabel: 'Withdraw',
  };
}

export function AnnouncementComposer({ initial }: { initial: AnnouncementSlot }) {
  const { gate, current, revision, save, error } = useAnnouncementEditor(initial);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [kind, setKind] = useState('update');
  const [audience, setAudience] = useState('everyone');
  const [duration, setDuration] = useState('48');
  const [custom, setCustom] = useState('');
  const hours = Number(duration === 'custom' ? custom : duration);
  const draft = publishSchema.safeParse({ action: 'publish', revision, title, message, kind, audience, hours }).data;
  const posting = gate.target?.action === 'publish';
  const dialog = confirmation(gate.target);
  useEffect(() => () => { toast.dismiss(PREVIEW); }, []);

  return (
    <div className="flex flex-col gap-4 p-4">
      <LivePost post={current} withdraw={() => gate.request({ action: 'withdraw', revision })} />
      <SectionHeader variant="sub" label="New announcement" />
      <Field label="Title" hint={`${title.length} / ${TITLE_LIMIT}`}>
        <Input maxLength={TITLE_LIMIT} value={title} onChange={(event) => setTitle(event.target.value)} />
      </Field>
      <Field label="Message" hint={`${message.length} / ${MESSAGE_LIMIT}`}>
        <Textarea rows={4} maxLength={MESSAGE_LIMIT} value={message} onChange={(event) => setMessage(event.target.value)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Message type">
          <Select items={kindItems} value={kind} onValueChange={setKind} />
        </Field>
        <Field label="Audience">
          <Select items={audienceItems} value={audience} onValueChange={setAudience} />
        </Field>
        <Field label="Expires after">
          <Select items={durations} value={duration} onValueChange={setDuration} />
        </Field>
      </div>
      {duration === 'custom' && (
        <Field label="Hours after posting" hint={`Choose 1 to ${MAX_HOURS} whole hours.`}
          invalid={custom !== '' && !publishSchema.shape.hours.safeParse(hours).success}>
          <Input type="number" min={1} max={MAX_HOURS} value={custom} onChange={(event) => setCustom(event.target.value)} />
        </Field>
      )}
      <ReadoutLine label="Shown once on the next visit" note="Once per account or guest browser. A new post replaces the current one." />
      <div className="flex flex-wrap justify-end gap-2">
        <Button disabled={!draft} onClick={() => draft && showAnnouncement(draft, PREVIEW)}>Preview toast</Button>
        <Button variant="primary" disabled={!draft} onClick={() => {
          toast.dismiss(PREVIEW);
          if (draft) gate.request(draft);
        }}>Post announcement</Button>
      </div>
      <ConfirmDialog
        open={gate.open}
        onOpenChange={(open) => { if (!open) gate.cancel(); }}
        busy={gate.busy}
        error={error}
        tone={posting ? 'neutral' : 'danger'}
        {...dialog}
        onConfirm={async () => {
          if (await save()) {
            setTitle('');
            setMessage('');
          }
        }}
      />
    </div>
  );
}
