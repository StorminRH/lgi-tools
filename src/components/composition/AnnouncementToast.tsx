'use client';

import { Button } from '@/components/ui/button';
import { AlertIcon, CloseIcon, InfoIcon, StarIcon } from '@/components/ui/icons';
import { Pill } from '@/components/ui/pill';
import { scrollArea } from '@/components/ui/scroll-area';
import { SectionHead } from '@/components/ui/section-head';
import { toast } from '@/components/ui/toast';
import type { AnnouncementContent } from '@/data/announcements/api-contract';

export const announcementKinds = {
  update: { label: 'Site update', tone: 'green', Icon: InfoIcon },
  feature: { label: 'New feature', tone: 'blue', Icon: StarIcon },
  maintenance: { label: 'Maintenance', tone: 'orange', Icon: AlertIcon },
} as const;

/** `onClose` runs when the reader closes the post, not when it is removed for them. */
export function showAnnouncement(post: AnnouncementContent, id: string, onClose?: () => void) {
  const { label, tone, Icon } = announcementKinds[post.kind];
  const close = () => {
    onClose?.();
    toast.dismiss(id);
  };
  toast.custom(() => (
    <div className="flex w-80 max-w-full flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <Pill tone={tone}><Icon size={14} />{label}</Pill>
        <Button variant="ghost" size="sm" aria-label="Dismiss announcement" onClick={close}>
          <CloseIcon size={16} />
        </Button>
      </div>
      <SectionHead
        title={post.title}
        description={post.message}
        className={`${scrollArea} max-h-[45dvh] overflow-y-auto whitespace-pre-line wrap-anywhere`}
      />
      <Button className="self-end" size="sm" variant="primary" onClick={close}>Got it</Button>
    </div>
  ), { id, position: 'bottom-right', duration: Infinity });
}
