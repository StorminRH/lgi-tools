'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useStyleProperty } from './use-style-ref';

export function Measured({ width, height, preload, children }: {
  width?: number;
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
    if (!element || width !== undefined) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setMeasured(Math.floor(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [width]);
  const resolved = width ?? measured;
  return (
    <div ref={reserve} className="w-full min-w-0">
      {resolved === undefined ? null : children(resolved)}
    </div>
  );
}
