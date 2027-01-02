import { useEffect, useState } from 'react';
import { loadSystemStatics } from './client';

/** One empty list while loading or without a system, so memos keyed on the codes hold. */
const NO_STATIC_CODES: readonly string[] = [];

export function useSystemStaticCodes(systemId: number): readonly string[] {
  const [result, setResult] = useState<{ systemId: number; codes: readonly string[] } | null>(null);
  useEffect(() => {
    if (systemId <= 0) return;
    let alive = true;
    const show = (codes: readonly string[]) => {
      if (alive) setResult(previous => previous?.systemId === systemId && previous.codes === codes
        ? previous
        : { systemId, codes });
    };
    void loadSystemStatics(systemId, show).then(show, () => {});
    return () => { alive = false; };
  }, [systemId]);
  return result?.systemId === systemId ? result.codes : NO_STATIC_CODES;
}
