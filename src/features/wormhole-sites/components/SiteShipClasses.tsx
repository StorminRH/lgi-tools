import { summariseSiteShipClasses } from '../npc-summary';
import { SLEEPER_CLASS_LABEL } from '../sleeper-classes';
import type { SiteDetail } from '../types';
import { ShipClassIcon } from './ShipClassIcon';

export function SiteShipClasses({ site, labels = false }: {
  site: Pick<SiteDetail, 'waves'>;
  labels?: boolean;
}) {
  const classes = summariseSiteShipClasses(site);
  if (!classes.length) return null;

  return (
    <span className="ml-auto inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-muted">
      {classes.map(({ code, count }) => (
        <span key={code} className="inline-flex items-center gap-1">
          <ShipClassIcon code={code} size={16} decorative />
          <span className={labels ? undefined : 'sr-only'}>{SLEEPER_CLASS_LABEL[code]}</span>
          <span className="font-data text-text">{count}</span>
        </span>
      ))}
    </span>
  );
}
