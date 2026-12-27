/**
 * Text only a screen reader hears, read out each time it changes. Keep it
 * mounted and change its text: a region added with its text already in it is
 * often not announced.
 */
export function StatusAnnouncement({ children }: { children: string }) {
  return (
    <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
      {children}
    </span>
  );
}
