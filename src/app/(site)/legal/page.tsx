import './page.css';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cardSurface } from '@/components/ui/card';
import { cn } from '@/components/ui/cn';
import { PageHead } from '@/components/ui/page-head';
import { PageShell } from '@/components/ui/page-shell';
import { Prose } from '@/components/ui/prose';
import { SectionLabel } from '@/components/ui/section-label';
import { ExternalLink } from '@/components/ui/text-link';
import { eyebrow } from '@/components/ui/type-roles';
import { EVE_AUTHORIZED_APPS_URL } from '@/platform/auth/eve-sso-constants';
import { buildPageMetadata } from '@/lib/page-metadata';

export const metadata = buildPageMetadata({
  title: 'Privacy',
  description:
    'What LGI.tools collects, who can see your EVE data and how to manage or delete it.',
  canonical: '/legal',
});

function LegalCard({
  title,
  reveal,
  children,
}: {
  title: string;
  reveal: string;
  children: ReactNode;
}) {
  return (
    <section className={cn(cardSurface, 'reveal px-5 py-6 sm:px-8 sm:py-7', reveal)}>
      <h2 className="mb-6 font-display text-h3 font-bold leading-none tracking-optical text-name">
        {title}
      </h2>
      {children}
    </section>
  );
}

function LegalSection({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-8 last:mb-0">
      <SectionLabel className="mb-cluster">{label}</SectionLabel>
      {children}
    </section>
  );
}

export default function LegalPage() {
  return (
    <PageShell mode="reading">
      <PageHead
        title="Privacy"
        meta={
          <span className={eyebrow()}>
            Last updated <b className="text-name font-semibold">22 Dec 2026</b>
          </span>
        }
      />

      <div className="pb-16">
        <Prose className="flex flex-col gap-6">
          <div>
            <p>
              LGI.tools is an independent EVE Online hobby project developed by Lo-Gang Industries.
              We don’t sell your data, run ads, share your information with advertisers or track you
              across unrelated websites.
            </p>
            <p>
              Here’s what we collect, who can see it and how to manage it. For help with your
              data, email <a href="mailto:lgi.tools@pm.me">lgi.tools@pm.me</a>.
            </p>
          </div>

          <LegalCard title="Your EVE Online data" reveal="reveal-1">
            <LegalSection label="Signing in and granting access">
              <p>
                You sign in directly with{' '}
                <ExternalLink href="https://developers.eveonline.com/docs/services/sso/">
                  EVE Online’s Single Sign-On (SSO)
                </ExternalLink>
                . LGI.tools never receives or stores your EVE password.
              </p>
              <p>
                When you authorise a character, EVE shows you the permissions we’re requesting.
                These permissions, also called scopes, determine which private information we can
                access through EVE’s official API (ESI).
              </p>
              <p>
                The permissions we request may change as we add, update or retire features. If a
                feature needs additional permissions, we may ask you to reauthorise your character.
                Open <strong>Granted access</strong> in{' '}
                <Link href="/settings/characters">Character Settings</Link> to see what each
                character has authorised and why.
              </p>
            </LegalSection>

            <LegalSection label="How we use your data">
              <p>
                Depending on the tools you use and the permissions you grant, we retrieve information
                about your characters, their activities, possessions, finances and corporations.
                We encrypt the EVE tokens we store to refresh this information between sign-ins.
              </p>
              <p>
                We save copies so pages load faster, make fewer requests to EVE and stay useful
                during downtime. Some features keep a history so you can see changes over time,
                such as your daily net worth.
              </p>
            </LegalSection>

            <LegalSection label="Corporation data">
              <p>
                What you can see depends on your linked characters, their corporation membership
                and roles, and the sharing settings your directors manage in{' '}
                <Link href="/settings/corporations">Corporation Settings</Link>. Leaving a corporation or
                deleting your account doesn’t erase shared records that other members can access.
              </p>
            </LegalSection>

            <LegalSection label="Character transfers">
              <p>
                When we detect a change of ownership, we remove the previous owner’s account link
                and stored credentials. The new owner must authorise the character separately.
                We reassess corporation access using the new owner’s linked characters and current
                roles. If you’re selling a character, we recommend purging its data before the transfer.
              </p>
            </LegalSection>
          </LegalCard>

          <LegalCard title="Atlas and location tracking" reveal="reveal-2">
            <LegalSection label="Shared maps">
              <p>
                Map owners and admins decide who can view and edit a map. Anyone with access can
                see the systems, connections, signatures and notes you add. The activity log can
                show your character or account name alongside recent removals and restores.
              </p>
            </LegalSection>

            <LegalSection label="Live tracking">
              <p>
                You choose which characters to track on each map. While tracking is on, people
                with access to that map can see your character, current and previous systems,
                docking location, ship type and when the location was last updated.
              </p>
              <p>
                Atlas uses this information to show pilot locations and map connections as you
                travel. To stop sharing updates, choose <strong>Stop tracking</strong> for that
                character on each map. Closing the tab doesn’t turn tracking off. Your previous
                contributions stay on the map.
              </p>
            </LegalSection>
          </LegalCard>

          <LegalCard title="Site usage and feedback" reveal="reveal-3">
            <LegalSection label="Understanding how pilots use LGI.tools">
              <p>
                We use our admin dashboard to see which tools pilots use, how often they return
                and where they encounter problems. We record page visits, selected actions,
                referring websites and campaign tags. Page addresses include query parameters,
                which can contain search terms, filters or map IDs.
              </p>
              <p>
                A random browser ID connects visits and actions from the same browser. When you’re
                signed in, we can also associate page views and some activity with your character
                and account. For example, we count how often pilots copy a Multibuy list without
                recording the contents of their clipboard.
              </p>
            </LegalSection>

            <LegalSection label="Performance and security">
              <p>
                We use page addresses, loading times, browser and device information, and request
                performance to diagnose errors and improve reliability. We also process IP addresses
                and browser information to manage sessions and prevent abuse. We limit requests
                by IP address or, for some actions, by account.
              </p>
            </LegalSection>

            <LegalSection label="Cookies and browser storage">
              <p>
                We use cookies and browser storage to keep you signed in and remember preferences,
                recent searches and blueprints, and your visitor ID. When you see an announcement,
                we record that on your account if you’re signed in or in a cookie if you’re a guest.
              </p>
              <p>
                Clearing site data in your browser resets your visitor ID and may sign you out
                or clear preferences and local history. It doesn’t erase records on our servers.
              </p>
            </LegalSection>

            <LegalSection label="Feedback and support">
              <p>
                The Feedback button creates an issue in Linear with your title, message, category,
                the page address including any query parameters, and the LGI.tools version.
                We include your display name if you’re signed in. Otherwise, the report is labelled
                anonymous.
              </p>
              <p>
                Please leave passwords, tokens and sensitive details out of feedback. Issues you
                open on <ExternalLink href="https://github.com/StorminRH/lgi-tools/issues">GitHub</ExternalLink>{' '}
                are public. For privacy requests, email us directly.
              </p>
            </LegalSection>
          </LegalCard>

          <LegalCard title="Where your data goes" reveal="reveal-4">
            <LegalSection label="Services we use">
              <ul className="space-y-2">
                <li>
                  <p>
                    <ExternalLink href="https://developers.eveonline.com/">EVE Online</ExternalLink>{' '}
                    handles sign-in and provides game and character data.
                  </p>
                </li>
                <li>
                  <p>
                    <ExternalLink href="https://vercel.com/">Vercel</ExternalLink>{' '}
                    hosts the site, delivers pages and helps us monitor performance.
                  </p>
                </li>
                <li>
                  <p>
                    <ExternalLink href="https://neon.com/">Neon</ExternalLink>{' '}
                    stores account information, EVE data, settings and usage records.
                  </p>
                </li>
                <li>
                  <p>
                    <ExternalLink href="https://www.convex.dev/">Convex</ExternalLink>{' '}
                    runs shared Atlas maps and processes location data and temporary EVE access tokens for live tracking.
                  </p>
                </li>
                <li>
                  <p>
                    <ExternalLink href="https://upstash.com/">Upstash</ExternalLink>{' '}
                    stores temporary counters to limit requests and protect the site.
                  </p>
                </li>
                <li>
                  <p>
                    <ExternalLink href="https://linear.app/">Linear</ExternalLink>{' '}
                    stores feedback, bug reports and feature requests.
                  </p>
                </li>
              </ul>
            </LegalSection>

            <LegalSection label="How long we keep information">
              <p>
                We keep account and linked character data while we need it to provide your tools.
                You can remove it using the controls below. We schedule routine cleanup for the
                following records.
              </p>
              <ul className="my-4 space-y-2">
                <li>
                  <p>
                    <strong>7 days</strong> for Atlas activity such as removing or restoring branches and signatures.
                  </p>
                </li>
                <li>
                  <p>
                    <strong>30 days</strong> to recover a deleted map from Trash. Its creator can request permanent deletion sooner.
                  </p>
                </li>
                <li>
                  <p>
                    <strong>180 days</strong> for site usage and activity logs.
                  </p>
                </li>
                <li>
                  <p>
                    <strong>400 days</strong> for corporation access audits, EVE authorisation status changes and corporation asset sync summaries.
                  </p>
                </li>
              </ul>
              <p>
                Corporation audits help us investigate access decisions. They can include the
                account, character and corporation IDs, when access was allowed or denied, and why.
              </p>
              <p>
                Sign-in sessions last seven days and can renew while you’re active. Browser
                preferences and visitor IDs remain until cleared or replaced. Scheduled cleanup
                can take additional time to finish.
              </p>
            </LegalSection>
          </LegalCard>

          <LegalCard title="Managing and deleting your data" reveal="reveal-5">
            <LegalSection label="Unlink a character">
              <p>
                <Link href="/settings/characters">Character Settings</Link> lets you disconnect
                a character if you have another one linked. Unlinking can leave previously saved
                information in place. If you want to erase that data, use <strong>Purge</strong>{' '}
                while the character is still linked.
              </p>
            </LegalSection>

            <LegalSection label="Purge a character">
              <p>
                In <Link href="/settings/account">Account Settings</Link>, choose <strong>Purge</strong>{' '}
                to remove a character’s private EVE data and credentials. This also removes entire
                days from your net worth history if their totals included that character.
              </p>
              <p><strong>Purging your last linked character also deletes your LGI.tools account.</strong></p>
            </LegalSection>

            <LegalSection label="Delete your account">
              <p>
                Choose <strong>Delete account</strong> in <Link href="/settings/account">Account Settings</Link>{' '}
                to remove your account, sessions, linked characters, personal settings and maps you own.
              </p>
              <p>
                Public game data, shared corporation records, audit and operational logs, and
                contributions to other people’s maps may remain. Deleting your account doesn’t
                automatically remove usage records linked only to your browser ID or feedback sent to Linear.
              </p>
            </LegalSection>

            <LegalSection label="Revoke EVE authorisation">
              <p>
                You can withdraw access through EVE Online’s{' '}
                <ExternalLink href={EVE_AUTHORIZED_APPS_URL}>Authorized Applications</ExternalLink>{' '}
                page. This stops future access through that authorisation. It doesn’t erase
                information LGI.tools has already stored.
              </p>
            </LegalSection>

            <LegalSection label="Privacy requests">
              <p>
                Email <a href="mailto:lgi.tools@pm.me">lgi.tools@pm.me</a> with questions or
                to request a copy, correction or deletion of your data. We may need to verify
                that you own the account before we can help.
              </p>
            </LegalSection>
          </LegalCard>

          <LegalCard title="Credits and source code" reveal="reveal-6">
            <LegalSection label="Community data credits">
              <p>
                Per-system wormhole statics are refreshed from{' '}
                <ExternalLink href="https://anoik.is">anoik.is</ExternalLink>
                . Before a snapshot can be promoted, LGI.tools cross-checks it
                against the MIT-licensed Pathfinder lineage data published by{' '}
                <ExternalLink href="https://github.com/exodus4d/pathfinder">exodus4d</ExternalLink>
                .
              </p>
            </LegalSection>

            <LegalSection label="Open-source licensing">
              <p>
                LGI.tools is open source under the{' '}
                <ExternalLink href="https://github.com/StorminRH/lgi-tools/blob/main/LICENSE">MIT License</ExternalLink>.
                You can review the code on{' '}
                <ExternalLink href="https://github.com/StorminRH/lgi-tools">GitHub</ExternalLink>.
              </p>
            </LegalSection>
          </LegalCard>

          <div className={cn(cardSurface, 'legal-note reveal reveal-4')}>
            <p>
              <b>EVE Online</b> and the EVE logo are registered trademarks of Fenris Creations
              (formerly CCP hf, rebranded 2026-05-06). All artwork, screenshots, characters,
              vehicles, storylines, world facts, and other recognizable features of the intellectual
              property relating to these trademarks are likewise the intellectual property of Fenris
              Creations.
            </p>
            <p>
              LGI.tools is an independent third-party tool built by EVE Online players for EVE Online
              players. It is not affiliated with, endorsed by, or sponsored by Fenris Creations. All
              EVE Online-related content here is used under Fenris Creations&apos; third-party
              developer license.
            </p>
          </div>
        </Prose>
      </div>
    </PageShell>
  );
}
