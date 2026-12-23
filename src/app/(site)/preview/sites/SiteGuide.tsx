'use client';

import { type ReactNode, ViewTransition } from 'react';
import { PANELS_MOTION, SHEET_MOTION } from '@/components/composition/board/board-motion';
import { EveImage } from '@/components/eve-image';
import { backAction, Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/components/ui/cn';
import { eyebrow, pageTitle } from '@/components/ui/type-roles';
import { eveImageSrc } from '@/lib/eve-image';
import { formatIskShort } from '@/lib/format/isk';
import { formatQuantity } from '@/lib/format/number';
import { profileScale, ResourceTable, RunProfile, SitePortrait, SiteTags, TackleChips, WaveSequence } from './parts';
import { briefingLines, groupRank, relatedBriefs, shortEhp, siteSubtitle, type SiteBrief } from './site-brief';

/** One portrait shared by a site's list entry and its guide, so it morphs between them. */
export function siteTransitionName(id: number): string {
  return `site-${id}`;
}

function GuideSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-28">
      <h2 className="mb-3 border-b border-border-soft pb-2 font-display text-h2 font-bold text-name">{title}</h2>
      {children}
    </section>
  );
}

export function Briefing({ site }: { site: SiteBrief }) {
  return (
    <ul className="flex flex-col gap-2 text-body leading-relaxed text-text">
      {briefingLines(site).map((line) => (
        <li key={line} className="flex gap-3">
          <span aria-hidden className="mt-[0.7em] size-1.5 shrink-0 rounded-full bg-isk" />
          {line}
        </li>
      ))}
    </ul>
  );
}

/** Where written advice would go. Nothing has been written, and it says so. */
export function PilotNotes() {
  return (
    <div className="rounded-card border border-dashed border-border-active px-5 py-6 text-ui text-muted">
      <p className="text-nav text-text">No pilot notes for this site yet.</p>
      <p className="mt-1">Written advice, example fits and videos would sit here, next to the live numbers instead of replacing them.</p>
    </div>
  );
}

export function RelatedSites({ site, sites, onOpen }: { site: SiteBrief; sites: readonly SiteBrief[]; onOpen: (id: number) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {relatedBriefs(site, sites).map((peer) => (
        <Button key={peer.id} variant="bare" onClick={() => onOpen(peer.id)} className="rounded-card text-left">
          <Card hover className="flex w-full items-center gap-3 p-3">
            <SitePortrait image={peer.image} size={40} />
            <span className="min-w-0">
              <span className="block truncate text-ui font-semibold text-name">{peer.name}</span>
              <span className="font-data text-micro text-muted">{formatIskShort(peer.value)} ISK</span>
            </span>
          </Card>
        </Button>
      ))}
    </div>
  );
}

function FactRow({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border-soft px-4 py-2 last:border-b-0">
      <dt className="text-ui text-muted">{label}</dt>
      <dd className="text-right font-data text-ui tabular-nums text-name">
        {value}
        {note && <span className="block text-micro text-muted">{note}</span>}
      </dd>
    </div>
  );
}

function combatFacts(site: SiteBrief, sites: readonly SiteBrief[]) {
  if (site.peak === null) return [];
  return [
    { label: 'Peak DPS', value: formatQuantity(site.peak.dps), note: groupRank(site, sites, (peer) => peer.peak?.dps ?? 0) },
    { label: 'Total EHP', value: shortEhp(site.ehp), note: groupRank(site, sites, (peer) => peer.ehp) },
    { label: 'Largest alpha', value: formatQuantity(Math.max(...site.waves.map((wave) => wave.alpha))) },
    { label: 'Waves', value: site.waves.length },
  ];
}

/** The wiki-style fact box: the hull, then the figures with where they rank. */
function Infobox({ site, sites }: { site: SiteBrief; sites: readonly SiteBrief[] }) {
  return (
    <Card as="section" aria-label="Site facts" className="overflow-hidden">
      {site.image?.hull && (
        <EveImage source="eve" family="type-render" src={eveImageSrc('type-render', site.image.typeId)} alt="" width={256} height={256} className="h-44 w-full object-cover" />
      )}
      <dl>
        <FactRow label="Found as" value={siteSubtitle(site)} />
        <FactRow label={site.waveDriven ? 'Blue loot' : 'Resources'} value={`${formatIskShort(site.value)} ISK`} note={groupRank(site, sites, (peer) => peer.value)} />
        {site.waveDriven && <FactRow label="ISK per EHP" value={formatQuantity(site.iskPerEhp)} note={groupRank(site, sites, (peer) => peer.iskPerEhp)} />}
        {combatFacts(site, sites).map((fact) => (
          <FactRow key={fact.label} {...fact} />
        ))}
      </dl>
      <div className="border-t border-border-soft px-4 py-3">
        <div className={cn(eyebrow({ size: 'micro' }), 'mb-2')}>Most in one wave</div>
        <TackleChips tackle={site.tackle} />
      </div>
    </Card>
  );
}

function sectionsFor(site: SiteBrief) {
  return [
    { id: 'briefing', label: 'Briefing' },
    ...(site.resources.length > 0 ? [{ id: 'resources', label: 'Resources' }] : []),
    ...(site.waves.length > 0 ? [{ id: 'waves', label: site.waveDriven ? 'Waves and triggers' : 'Defenders' }] : []),
    { id: 'notes', label: 'Pilot notes' },
    { id: 'related', label: 'Related sites' },
  ];
}

function OnThisPage({ site }: { site: SiteBrief }) {
  return (
    <nav aria-label="On this page" className="hidden xl:sticky xl:top-28 xl:block xl:self-start">
      <div className={cn(eyebrow(), 'mb-2')}>On this page</div>
      <ul className="border-l border-border-soft">
        {sectionsFor(site).map((section) => (
          <li key={section.id}>
            <a href={`#${section.id}`} className="-ml-px block border-l border-transparent py-1 pl-3 text-ui text-muted hover:border-isk hover:text-name">
              {section.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function GuideArticle({ site, sites, onOpen }: { site: SiteBrief; sites: readonly SiteBrief[]; onOpen: (id: number) => void }) {
  return (
    <article className="flex min-w-0 flex-col gap-10">
      <GuideSection id="briefing" title="Briefing">
        <Briefing site={site} />
        {site.waves.length > 1 && (
          <Card className="mt-5 px-4 pb-3 pt-4">
            <RunProfile site={site} scale={profileScale([site])} className="h-24" />
            <p className="mt-2 text-micro text-muted">Height is incoming DPS, width is hit points to clear.</p>
          </Card>
        )}
      </GuideSection>
      {site.resources.length > 0 && (
        <GuideSection id="resources" title="Resources">
          <Card><ResourceTable site={site} /></Card>
        </GuideSection>
      )}
      {site.waves.length > 0 && (
        <GuideSection id="waves" title={site.waveDriven ? 'Waves and triggers' : 'Defenders'}>
          <WaveSequence waves={site.waves} />
        </GuideSection>
      )}
      <GuideSection id="notes" title="Pilot notes">
        <PilotNotes />
      </GuideSection>
      <GuideSection id="related" title="Related sites">
        <RelatedSites site={site} sites={sites} onOpen={onOpen} />
      </GuideSection>
    </article>
  );
}

/**
 * One site as a wiki-style page, shown in place of the list. Each part is a
 * direct child of the caller's persistent container, as React needs for the
 * enter and exit animations to run.
 */
export function SiteGuide({ site, sites, backLabel, onBack, onOpen }: { site: SiteBrief; sites: readonly SiteBrief[]; backLabel: string; onBack: () => void; onOpen: (id: number) => void }) {
  return (
    <>
      <ViewTransition {...SHEET_MOTION} default="none">
        <header className="mb-8 flex flex-col gap-4">
          <Button variant="bare" onClick={onBack} className={backAction}>
            <span aria-hidden>←</span> {backLabel}
          </Button>
          <div className="flex items-center gap-5">
            <ViewTransition name={siteTransitionName(site.id)} share="morph" default="none">
              <SitePortrait image={site.image} size={112} className="shadow-cta-glow max-sm:size-18" />
            </ViewTransition>
            <div className="flex min-w-0 flex-col gap-2.5">
              <h1 className={pageTitle()}>{site.name}</h1>
              <SiteTags site={site} />
            </div>
          </div>
        </header>
      </ViewTransition>
      <ViewTransition {...PANELS_MOTION} default="none">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[10rem_minmax(0,1fr)_18rem]">
          <OnThisPage site={site} />
          <GuideArticle site={site} sites={sites} onOpen={onOpen} />
          <aside className="max-lg:order-first lg:sticky lg:top-28 lg:self-start">
            <Infobox site={site} sites={sites} />
          </aside>
        </div>
      </ViewTransition>
    </>
  );
}
