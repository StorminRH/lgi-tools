'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useStyleProperty } from './use-style-ref';

export function Measured({ height, preload, children }: {
  height?: number;
  preload?: () => Promise<unknown>;
  children: (width: number) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reserve = useStyleProperty('min-height', height === undefined ? '' : `${height}px`, ref);
  const [measured, setMeasured] = useState<number>();
  // Start the chunk while the observer determines its drawing width.
  useEffect(() => {
    void preload?.().catch(() => undefined);
  }, [preload]);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setMeasured(Math.floor(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={reserve} className="w-full min-w-0">
      {measured === undefined ? null : children(measured)}
    </div>
  );
}
