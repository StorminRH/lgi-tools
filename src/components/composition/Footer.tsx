import { IntentPrefetchLink } from '@/components/intent-prefetch-link';
import { PageFooter } from '@/components/ui/page-footer';
import { APP_VERSION } from '@/config/app-version';

export function Footer() {
  return (
    <PageFooter
      className="md:pr-[150px] max-md:pb-16"
      left={
        <span className="block max-w-[720px] text-muted tracking-[0.03em] leading-[1.7]">
          Lo-Gang Industries — EVE Online and all related marks are property of Fenris Creations.
          LGI.tools is an independent third-party tool, not affiliated with or endorsed by Fenris
          Creations.
        </span>
      }
      right={
        <span className="inline-flex items-center gap-4 tracking-[0.03em]">
          <IntentPrefetchLink href="/legal" className="text-muted">
            Privacy
          </IntentPrefetchLink>
          <IntentPrefetchLink href="/contact" className="text-muted">
            Contact
          </IntentPrefetchLink>
          <IntentPrefetchLink href="/changelog" className="text-muted">
            Changelog
          </IntentPrefetchLink>
          <span className="text-faint">v{APP_VERSION}</span>
        </span>
      }
    />
  );
}
