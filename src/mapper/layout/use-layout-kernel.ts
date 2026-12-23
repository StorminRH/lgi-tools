'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { ChainPosition } from '../chain/intents';
import { compassKernel } from './compass';
import {
  DEFAULT_LAYOUT_CONFIG,
  type LayoutConfig,
  type LayoutFacts,
  type LayoutKernel,
} from './layout-contract';
import type {
  LayoutWorkerRequest,
  LayoutWorkerResponse,
} from './layout.worker';
import { reportFailure } from '@/lib/failure-report';

export const LAYOUT_KERNEL_TEARDOWN = 'layout kernel teardown';

type Pending = {
  readonly facts: LayoutFacts;
  readonly config: LayoutConfig;
  readonly resolve: (positions: ReadonlyMap<number, ChainPosition>) => void;
  readonly reject: (error: unknown) => void;
};

function settleInProcess(
  pendingRef: { current: Map<number, Pending> },
  requestId: number,
  pending: Pending,
): void {
  void compassKernel(pending.facts, pending.config).then(
    (positions) => {
      pendingRef.current.delete(requestId);
      pending.resolve(positions);
    },
    (error: unknown) => {
      pendingRef.current.delete(requestId);
      pending.reject(error);
    },
  );
}

export function useLayoutKernel(): LayoutKernel {
  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef<Map<number, Pending>>(new Map());
  const nextIdRef = useRef(1);
  const deadRef = useRef(false);
  const fallbackOnlyRef = useRef(false);

  useEffect(() => {
    const pending = pendingRef.current;
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./layout.worker.ts', import.meta.url));
    } catch (error) {
      void reportFailure('map-layout', 'worker construction', error);
      fallbackOnlyRef.current = true;
      return;
    }

    workerRef.current = worker;
    deadRef.current = false;

    worker.onmessage = (event: MessageEvent<LayoutWorkerResponse>) => {
      const response = event.data;
      const pending = pendingRef.current.get(response.requestId);
      if (pending === undefined) return;

      if (response.kind === 'error') {
        const error = new Error(response.message);
        void reportFailure('map-layout', 'worker kernel', error);
        pendingRef.current.delete(response.requestId);
        pending.reject(error);
        return;
      }

      pendingRef.current.delete(response.requestId);
      pending.resolve(response.positions);
    };

    const die = (error: Event) => {
      if (deadRef.current) return;
      deadRef.current = true;
      void reportFailure('map-layout', 'worker', error);
      workerRef.current = null;
      try {
        worker?.terminate();
      } catch {
      }
      for (const [requestId, pending] of [...pendingRef.current.entries()]) {
        settleInProcess(pendingRef, requestId, pending);
      }
    };

    worker.addEventListener('error', die);
    worker.addEventListener('messageerror', die);

    return () => {
      worker?.removeEventListener('error', die);
      worker?.removeEventListener('messageerror', die);
      worker?.terminate();
      workerRef.current = null;
      for (const entry of pending.values()) {
        entry.reject(new Error(LAYOUT_KERNEL_TEARDOWN));
      }
      pending.clear();
    };
  }, []);

  return useCallback<LayoutKernel>((facts, config = DEFAULT_LAYOUT_CONFIG) => {
    if (fallbackOnlyRef.current || deadRef.current || workerRef.current === null) {
      return compassKernel(facts, config);
    }

    const requestId = nextIdRef.current;
    nextIdRef.current += 1;

    return new Promise((resolve, reject) => {
      const pending: Pending = { facts, config, resolve, reject };
      pendingRef.current.set(requestId, pending);
      const request: LayoutWorkerRequest = { requestId, facts, config };
      try {
        workerRef.current!.postMessage(request);
      } catch (error) {
        void reportFailure('map-layout', 'worker postMessage', error);
        deadRef.current = true;
        workerRef.current = null;
        settleInProcess(pendingRef, requestId, pending);
      }
    });
  }, []);
}
