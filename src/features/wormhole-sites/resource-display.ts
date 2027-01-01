import { indexByIdentity } from '@/lib/array';
import type { SiteResource } from './types';

// The same immutable rows feed the header, actions, search and price refresh.
export const displayableResources = indexByIdentity((resources: SiteResource[]) =>
  resources.filter((r) => r.resourceKind !== 'ore' || (r.units ?? 0) > 0),
);
