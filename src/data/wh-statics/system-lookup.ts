import { indexByIdentity } from '@/lib/array';
import { getSystemStatics, type PromotedStatics } from './queries';

const indexStatics = indexByIdentity((systems: PromotedStatics['systems']) =>
  new Map(systems.map(({ systemId, codes }) => [systemId, codes])),
);

export async function getStaticTypeCodes(systemId: number): Promise<readonly string[]> {
  const promoted = await getSystemStatics();
  return indexStatics(promoted.systems).get(systemId) ?? [];
}
