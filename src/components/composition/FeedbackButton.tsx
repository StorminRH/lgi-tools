'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/platform/auth/components/AuthProvider';

const FeedbackModal = dynamic(() => import('@/features/feedback/components/FeedbackModal').then((mod) => mod.FeedbackModal));

export function FeedbackButton({
  compact = false,
  embedded = false,
}: {
  compact?: boolean;
  embedded?: boolean;
}) {
  const { session, loading } = useAuth();
  const [open, setOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);

  return (
    <>
      <Button
        variant="secondary"
        size={compact ? 'sm' : 'md'}
        aria-label={compact ? 'Send feedback' : undefined}
        onClick={() => {
          setFormKey((key) => key + 1);
          setOpen(true);
        }}
        className={embedded ? 'size-10 p-0' : 'fixed bottom-4 right-4 z-dropdown'}
        data-map-feedback-chip={embedded || undefined}
        data-site-feedback={embedded ? undefined : ''}
      >
        {compact ? '?' : 'Feedback'}
      </Button>
      {/* Keep the dialog mounted through dismiss so it can restore focus. */}
      {formKey > 0 && (
        <FeedbackModal
          key={formKey}
          open={open}
          onClose={() => setOpen(false)}
          session={session}
          loading={loading}
        />
      )}
    </>
  );
}
