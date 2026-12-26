import { cn } from '@/components/ui/cn';
import { isSleeperClassCode, SLEEPER_CLASS_LABEL, type SleeperClassCode } from '../sleeper-classes';

const BRACKET: Record<SleeperClassCode, string> = {
  F: 'mask-[url(/icons/ccp/npc-frigate.png)]',
  C: 'mask-[url(/icons/ccp/npc-cruiser.png)]',
  B: 'mask-[url(/icons/ccp/npc-battleship.png)]',
  T: 'mask-[url(/icons/ccp/npc-sentry.png)]',
};

export function ShipClassIcon({
  code,
  size = 16,
  className,
}: {
  code: string;
  size?: number;
  className?: string;
}) {
  if (!isSleeperClassCode(code)) return null;
  return (
    <svg
      role="img"
      aria-label={SLEEPER_CLASS_LABEL[code]}
      width={size}
      height={size}
      className={cn(
        'text-hostile shrink-0 bg-current mask-contain mask-center mask-no-repeat',
        BRACKET[code],
        className,
      )}
    />
  );
}
