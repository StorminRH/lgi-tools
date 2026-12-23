import { cardSurface } from '@/components/ui/card';
import { cn } from '@/components/ui/cn';
import type { ChangelogMaster } from '../parse';
import { EntryCard } from './EntryCard';
import { LinkedText } from './LinkedText';

export function MasterSection({ master }: { master: ChangelogMaster }) {
  return (
    <section className={cn(cardSurface, 'reveal reveal-1 mb-11 px-4 py-5 last:mb-0 sm:px-7 sm:py-6')}>
      <div className="mb-[22px] flex flex-wrap items-baseline gap-x-3.5 gap-y-1 border-b border-border pb-3">
        <span
          data-changelog-master-version
          className="font-display text-stat font-bold leading-none tracking-optical text-name"
        >
          v{master.version}
        </span>
        {master.title && (
          <>
            <span className="hidden font-display text-h2 font-semibold leading-[1.2] text-muted sm:inline" aria-hidden="true">
              —
            </span>
            <span className="font-display text-h2 font-semibold leading-[1.2] tracking-optical text-isk">{master.title}</span>
          </>
        )}
      </div>
      {master.summary.length > 0 && (
        <div className="-mt-2 mb-[26px] flex max-w-[72ch] flex-col gap-[0.7em]">
          {master.summary.map((para, i) => (
            <p key={i} className="m-0 text-pretty text-body leading-[1.65] tracking-optical text-text"><LinkedText>{para}</LinkedText></p>
          ))}
        </div>
      )}
      {master.subVersions.map((entry) => (
        <EntryCard key={`${entry.version}-${entry.date}`} entry={entry} />
      ))}
    </section>
  );
}
