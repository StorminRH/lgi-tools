import { recordFeature } from '@/components/telemetry/client';

const recorded = new WeakSet<Element>();

/** Counts a mounted site card's first opening once, keyed by its `<details>`,
 * whether it expands in place or opens in the lightbox. */
export function recordSiteExpanded(details: Element): void {
  if (recorded.has(details)) return;
  recorded.add(details);
  recordFeature('site_expanded');
}
