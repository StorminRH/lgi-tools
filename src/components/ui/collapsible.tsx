import type { ComponentProps, ReactNode } from 'react';
import { cn } from './cn';

/**
 * The disclosure mark that turns when its Collapsible opens: collapsible.css
 * rotates `[data-chevron]` inside an open summary, so it turns only inside a
 * Collapsible header. It is hidden from screen readers, because the summary
 * already announces its state. `className` places it in a custom header;
 * `children` swaps the ▾ for another mark.
 */
export function CollapsibleChevron({ className, children = '▾' }: { className?: string; children?: ReactNode }) {
  return (
    <span data-chevron aria-hidden="true" className={cn('inline-block shrink-0 text-micro text-muted transition-transform', className)}>
      {children}
    </span>
  );
}

/**
 * A part of a sliding Collapsible's header that folds away in step while it is
 * open. The plain inner span is what shrinks, so spacing goes on `children`:
 * padding on the span itself would hold it open. In a flex column, name the
 * gap above it as `--fold-gap` and that folds too.
 */
export function CollapsibleFold({ className, children, ...rest }: ComponentProps<'span'>) {
  return <span data-fold className={className} {...rest}><span>{children}</span></span>;
}

/**
 * `chevron` adds a trailing CollapsibleChevron after the header. It sits on
 * the header's first text line, so a two-line ReadoutLine header keeps its
 * chevron level with the label and value.
 *
 * `slide` eases the content open and closed.
 */
export function Collapsible({
  header,
  children,
  defaultOpen = false,
  open,
  onOpenChange,
  chevron = false,
  slide = false,
  className,
  headerClassName,
}: {
  header: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  chevron?: boolean;
  slide?: boolean;
  className?: string;
  headerClassName?: string;
}) {
  return (
    <details
      open={open ?? defaultOpen}
      onToggle={onOpenChange ? (event) => {
        // A nested disclosure's toggle reaches here too in builds of React where toggle bubbles.
        if (event.target === event.currentTarget) onOpenChange(event.currentTarget.open);
      } : undefined}
      data-collapsible
      data-slide={slide || undefined}
      className={cn('border-b border-border-soft last:border-b-0 group', className)}
    >
      <summary
        className={cn(
          'w-full flex justify-between items-center gap-2 px-3.5 py-[7px] cursor-pointer select-none hover:bg-row-hover list-none [&::-webkit-details-marker]:hidden',
          headerClassName,
        )}
      >
        {header}
        {chevron ? (
          <span className="flex h-lh shrink-0 items-center self-start text-ui">
            <CollapsibleChevron />
          </span>
        ) : null}
      </summary>
      <div>{children}</div>
    </details>
  );
}
