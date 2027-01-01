import { IntentPrefetchLink } from '@/components/intent-prefetch-link';
import { AppHeaderShell } from './AppHeaderShell';
import { floatSurface } from '@/components/ui/card';
import { cn } from '@/components/ui/cn';

export function AppHeader() {
  return (
    <header
      className={cn(
        floatSurface,
        'app-header sticky top-3 z-sticky mx-3 mt-3 flex h-[56px] items-center gap-1 rounded-full pl-5 pr-2 text-ui max-lg:h-auto max-lg:flex-wrap max-lg:rounded-sheet max-lg:py-1.5 max-lg:pr-1.5',
      )}
    >
      <div className="flex items-center shrink-0 pr-1">
        <IntentPrefetchLink
          href="/"
          className="font-data font-extrabold text-lead tracking-copy uppercase text-name inline-flex items-center"
        >
          <span className="text-isk">[</span>
          <span className="px-[2px]">LGI</span>
          <span className="text-isk">]</span>
          <span className="text-muted font-normal">.tools</span>
        </IntentPrefetchLink>
      </div>
      <AppHeaderShell />
    </header>
  );
}
