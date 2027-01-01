import { InfoIcon } from '@/components/ui/icons';
import { Popover } from '@/components/ui/popover';
import { EWAR_ORDER, type EwarKey } from '../ewar';
import { SLEEPER_CLASS_CODES, SLEEPER_CLASS_LABEL } from '../sleeper-classes';
import { EffectBadge } from './EwarRow';
import { ShipClassIcon } from './ShipClassIcon';

const EFFECT_NAMES: Record<EwarKey, string> = {
  scram: 'Warp scrambler',
  web: 'Stasis webifier',
  neut: 'Energy neutralizer',
  rr: 'Remote repair',
};

export function IconKey() {
  return (
    <Popover
      label="Icon key"
      trigger={<><InfoIcon size={15} /> Icon key</>}
      triggerClassName="inline-flex items-center gap-1 whitespace-nowrap text-small text-text hover:text-name"
      align="end"
      openOnHover={false}
    >
      <div className="grid grid-cols-[auto_1fr] items-center justify-items-start gap-2">
        {EWAR_ORDER.map((effect) => (
          <div className="contents" key={effect}>
            <EffectBadge effect={effect} />
            {EFFECT_NAMES[effect]}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {SLEEPER_CLASS_CODES.map((code) => (
          <span className="flex items-center gap-1" key={code}>
            <ShipClassIcon code={code} decorative />
            {SLEEPER_CLASS_LABEL[code]}
          </span>
        ))}
      </div>
    </Popover>
  );
}
