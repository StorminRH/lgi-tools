'use client';

import { createClientResource } from '@/lib/client-resource';
import { apiFetchData } from '@/transport/api-fetch-data';
import { statusEndpoint } from './api-contract';

// A cold 200 starts a refresh behind the response. Keep the chip's shared
// retry active until we have a real answer, including an offline answer.
export const statusChip = createClientResource(async () => {
  const snapshot = await apiFetchData(statusEndpoint, 'Tranquility status');
  if (snapshot.status.state === 'unknown') throw new Error('Awaiting Tranquility status');
  return snapshot;
}, { revalidateOnMount: true });
