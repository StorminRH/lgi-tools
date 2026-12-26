'use client';

import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { usePreference } from '@/components/PreferencesProvider';
import { Dialog, DialogCloseButton } from '@/components/ui/dialog';
import { sitesDetailMode } from '@/lib/preferences';
import type { SiteDetail } from '../types';
import { recordSiteExpanded } from './site-expanded';
import { SiteCardHeader } from './SiteCardHeader';
import { SiteDetailsBody } from './SiteDetailsBody';

function findCardDisclosure(
  anchor: HTMLElement | null,
): { details: HTMLDetailsElement; summary: HTMLElement } | null {
  const details = anchor?.closest('[data-site-card]')?.querySelector<HTMLDetailsElement>('details');
  const summary = details?.querySelector<HTMLElement>(':scope > summary');
  return details && summary ? { details, summary } : null;
}

export function SiteCardLightbox({ site, query, onVisit }: {
  site: SiteDetail;
  query?: string;
  onVisit?: (id: number) => void;
}) {
  const [mode] = usePreference(sitesDetailMode);
  const nameId = useId();
  const anchorRef = useRef<HTMLSpanElement>(null);

  return (
    <span ref={anchorRef} className="contents">
      {mode === 'lightbox' && (
        <LightboxDialog site={site} query={query} nameId={nameId} anchorRef={anchorRef} onVisit={onVisit} />
      )}
    </span>
  );
}

function LightboxDialog({
  site,
  query,
  nameId,
  anchorRef,
  onVisit,
}: {
  onVisit?: (id: number) => void;
  site: SiteDetail;
  query?: string;
  nameId: string;
  anchorRef: RefObject<HTMLSpanElement | null>;
}) {
  const summaryRef = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const found = findCardDisclosure(anchorRef.current);
    if (!found) return;
    const { details, summary } = found;
    summaryRef.current = summary;
    if (details.open) details.open = false;
    // The details never open in this mode, so the expand listener never fires.
    const onClick = (e: Event) => {
      e.preventDefault();
      setOpen(true);
      onVisit?.(site.id);
      recordSiteExpanded(details);
    };
    summary.addEventListener('click', onClick);
    return () => summary.removeEventListener('click', onClick);
  }, [anchorRef, onVisit, site.id]);

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      labelledBy={nameId}
      finalFocus={summaryRef}
      className="sites-lightbox-dialog"
    >
      <div className="sites-lightbox-panel rounded-panel max-sm:rounded-none">
        <div className="sticky top-0 z-sticky flex justify-end border-b border-border-soft glass-dense px-2 py-1.5">
          <DialogCloseButton label="Close" className="px-1.5 py-0.5" />
        </div>
        <div className="sites-lightbox-zoom pb-3">
          <div className="flex flex-col gap-2 px-[17px] pb-[13px] pt-[15px]">
            <SiteCardHeader site={site} nameId={nameId} />
          </div>
          <SiteDetailsBody site={site} query={query} expanded />
        </div>
      </div>
    </Dialog>
  );
}
