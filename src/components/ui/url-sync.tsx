'use client';

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export function UrlSync({
  basePath,
  entityId,
  className,
  hidden,
  children,
}: {
  basePath: string;
  entityId: number | string;
  className?: string;
  hidden?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const details = root.querySelector<HTMLDetailsElement>('details');
    if (!details) return;

    const onToggle = () => {
      const { origin, search, pathname, hash } = window.location;
      const own = new URL(basePath, origin);
      if (basePath.includes('#')) own.hash += `/${entityId}`;
      else own.pathname += `/${entityId}`;
      // Another entry may hold the address by now; closing this one leaves it alone.
      if (!details.open && (own.pathname !== pathname || own.hash !== hash)) return;
      const url = details.open ? own : new URL(basePath, origin);
      url.search = search;
      window.history.replaceState(null, '', url);
    };

    details.addEventListener('toggle', onToggle);
    return () => details.removeEventListener('toggle', onToggle);
  }, [basePath, entityId]);

  return <div ref={ref} className={className} hidden={hidden}>{children}</div>;
}
