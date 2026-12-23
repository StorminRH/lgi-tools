import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { PageShell } from '@/components/ui/page-shell';
import { listPricedSiteDetails } from '@/features/wormhole-sites/queries';
import { BoardConcept } from '../BoardConcept';
import { CardsConcept } from '../CardsConcept';
import { MatrixConcept } from '../MatrixConcept';
import { ProfileConcept } from '../ProfileConcept';
import { siteBrief } from '../site-brief';

export const metadata: Metadata = { title: 'Sites layout concepts', robots: { index: false } };

const CONCEPTS = { board: BoardConcept, cards: CardsConcept, profile: ProfileConcept, matrix: MatrixConcept };

export function generateStaticParams() {
  return Object.keys(CONCEPTS).map((concept) => ({ concept }));
}

async function ConceptView({ params }: { params: Promise<{ concept: string }> }) {
  const { concept } = await params;
  if (!Object.hasOwn(CONCEPTS, concept)) notFound();
  const Concept = CONCEPTS[concept as keyof typeof CONCEPTS];
  return <Concept sites={(await listPricedSiteDetails()).map(siteBrief)} />;
}

/** Four layouts for issue 734, on the live catalogue. Not linked from the site. */
export default function SiteConceptPage({ params }: { params: Promise<{ concept: string }> }) {
  return (
    <PageShell mode="workspace">
      <Suspense fallback={null}>
        <ConceptView params={params} />
      </Suspense>
    </PageShell>
  );
}
