import type { FeatureAction } from '@/data/telemetry/types';
import { telemetryEndpoint } from '@/data/telemetry/api-contract';
import { postBeacon } from '@/transport/beacon';
import type { RequestInputOf } from '@/transport/endpoint';

export function postTelemetry(event: RequestInputOf<typeof telemetryEndpoint>): void {
  postBeacon(telemetryEndpoint, event.action === 'page_view' ? { ...event, metadata: event.metadata ?? {} } : event);
}

const VISITOR_KEY = 'lgi:visitor_id';

export function getOrCreateVisitorId(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const existing = window.localStorage.getItem(VISITOR_KEY);
    if (existing) return existing;
    const fresh = crypto.randomUUID();
    window.localStorage.setItem(VISITOR_KEY, fresh);
    return fresh;
  } catch {
    return null;
  }
}

export function recordFeature(action: FeatureAction): void {
  try {
    const visitor = getOrCreateVisitorId();
    postTelemetry({ action, metadata: visitor ? { visitor_id: visitor } : {} });
  } catch {
    // A rejected beacon must never interrupt a completed action or navigation.
  }
}
