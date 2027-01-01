'use client';

import Link from 'next/link';
import { type ComponentProps, useState } from 'react';

/**
 * Cross-tool links wait for hover, focus or touch before loading another
 * workspace. Lists of related pages can warm their shared shell up front.
 */
export function IntentPrefetchLink({
  prefetchShell = false,
  onMouseEnter,
  onFocus,
  onTouchStart,
  ...props
}: Omit<ComponentProps<typeof Link>, 'prefetch'> & { prefetchShell?: boolean }) {
  const [intent, setIntent] = useState(false);
  return (
    <Link
      {...props}
      prefetch={intent ? true : prefetchShell ? null : false}
      onMouseEnter={(event) => {
        setIntent(true);
        onMouseEnter?.(event);
      }}
      onFocus={(event) => {
        setIntent(true);
        onFocus?.(event);
      }}
      onTouchStart={(event) => {
        setIntent(true);
        onTouchStart?.(event);
      }}
    />
  );
}
