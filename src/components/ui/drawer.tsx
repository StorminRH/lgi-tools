'use client';

import { Drawer as Base } from '@base-ui/react/drawer';
import type { ComponentProps, ReactNode, Ref } from 'react';
import { cn } from './cn';
import { scrollArea } from './scroll-area';

export function Drawer({
  title,
  trigger,
  triggerRef,
  finalFocus,
  triggerClassName,
  className,
  children,
}: {
  title: string;
  trigger: ReactNode;
  triggerRef?: Ref<HTMLButtonElement>;
  finalFocus?: ComponentProps<typeof Base.Popup>['finalFocus'];
  triggerClassName?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Base.Root swipeDirection="down">
      <Base.Trigger
        ref={triggerRef}
        type="button"
        data-drawer-trigger
        className={triggerClassName}
      >
        {trigger}
      </Base.Trigger>
      <Base.Portal>
        <Base.Backdrop
          data-drawer-backdrop
          className="fixed inset-0 z-overlay min-h-dvh bg-backdrop-dim opacity-[calc(1-var(--drawer-swipe-progress))] transition-opacity duration-panel ease-panel data-swiping:transition-none data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:duration-0 motion-reduce:transition-none supports-[-webkit-touch-callout:none]:absolute"
        />
        <Base.Viewport className="fixed inset-0 z-overlay flex items-end justify-center">
          <Base.Popup
            finalFocus={finalFocus}
            data-drawer-popup
            className={cn(
              scrollArea,
              'max-h-[75dvh] w-full overflow-y-auto overscroll-contain rounded-t-sheet border border-b-0 border-border glass-dense glass-lit px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3 text-text shadow-dd outline-hidden touch-auto',
              '[transform:translateY(var(--drawer-swipe-movement-y))] transition-transform duration-panel ease-panel data-swiping:select-none data-swiping:transition-none',
              'data-ending-style:[transform:translateY(calc(100%+2px))] data-starting-style:[transform:translateY(calc(100%+2px))] motion-reduce:duration-0 motion-reduce:transition-none',
              className,
            )}
          >
            <div
              className="mx-auto mb-3 h-1 w-10 rounded-full bg-border-active"
              aria-hidden="true"
            />
            <Base.Content data-drawer-content>
              <Base.Title className="mb-3 font-ui text-h3 font-semibold text-name">
                {title}
              </Base.Title>
              {children}
            </Base.Content>
          </Base.Popup>
        </Base.Viewport>
      </Base.Portal>
    </Base.Root>
  );
}

export const DrawerClose = Base.Close;
