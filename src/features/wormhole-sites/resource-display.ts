import type { SiteResource } from './types';

// The same immutable rows feed the header, actions, search and price refresh.
const visible = new WeakMap<SiteResource[], SiteResource[]>();

export function displayableResources(resources: SiteResource[]): SiteResource[] {
  const cached = visible.get(resources);
  if (cached) return cached;
  const result = resources.filter((r) => r.resourceKind !== 'ore' || (r.units ?? 0) > 0);
  visible.set(resources, result);
  return result;
}
