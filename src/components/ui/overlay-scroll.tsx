'use client';

import { ScrollArea as Base } from '@base-ui/react/scroll-area';
import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * A vertical scroller whose bar floats over the content, for content that runs
 * edge to edge and would sit off center beside a bar with its own column. The
 * bar shows only when something overflows. It fits a fixed height, or a flex
 * column that only has a maximum; for ordinary padded content use `scrollArea`.
 */
export function OverlayScroll({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <Base.Root className={cn('relative flex min-h-0 flex-col', className)}>
      <Base.Viewport
        data-overlay-scroll
        className="min-h-0 overscroll-contain outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-isk"
      >
        <Base.Content className="min-w-0!">{children}</Base.Content>
      </Base.Viewport>
      <Base.Scrollbar className="flex w-2.5 justify-center py-0.5">
        <Base.Thumb className="w-1.5 rounded-full bg-scroll-thumb hover:bg-scroll-thumb-hover" />
      </Base.Scrollbar>
    </Base.Root>
  );
}
