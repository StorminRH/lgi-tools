'use client';

import { IntentPrefetchLink } from '@/components/intent-prefetch-link';
import { CharacterPortrait } from '@/components/character-portrait';
import { EveImage } from '@/components/eve-image';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { eyebrow } from '@/components/ui/type-roles';
import { LocalSyntheticPilotControl } from '@/components/composition/LocalSyntheticPilotControl';
import { startEveSignIn } from '@/platform/auth/link-character';
import { signOutAndLeave } from '@/platform/auth/reload-document-home';
import { useAuth } from '@/platform/auth/components/AuthProvider';
import { AccountMenu } from './AccountMenu';

type SignedInSession = NonNullable<ReturnType<typeof useAuth>['session']>;

function AdminChip({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <IntentPrefetchLink href="/admin" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
      Admin
    </IntentPrefetchLink>
  );
}

export function EveSignInButton({
  callbackURL,
  size = 'sm',
}: {
  callbackURL?: string;
  size?: 'sm' | 'lg';
}) {
  return (
    <button
      type="button"
      onClick={() => startEveSignIn(callbackURL)}
      className={
        size === 'lg'
          ? 'inline-flex items-center rounded-ctl shadow-cta-glow transition-[filter] hover:brightness-110'
          : 'inline-flex items-center hover:opacity-80 transition-opacity'
      }
    >
      <EveImage
        source="static"
        src="/eve-sso-login-black-large.png"
        alt="Log in with EVE Online"
        width={270}
        height={45}
        className={size === 'lg' ? 'h-11 w-auto' : 'h-8 w-auto'}
      />
    </button>
  );
}

function SignedInCluster({
  variant,
  session,
  showAdminLink,
}: {
  variant: 'menu' | 'flat';
  session: SignedInSession;
  showAdminLink: boolean;
}) {
  if (variant === 'flat') {
    return (
      <div className="flex items-center gap-3">
        <AdminChip show={showAdminLink} />
        <Tooltip content={session.name}>
          <IntentPrefetchLink
            href="/settings/characters"
            aria-label={`${session.name} — manage your characters`}
            className="flex items-center transition-opacity hover:opacity-80"
          >
            <CharacterPortrait
              characterId={session.characterId}
              name={session.name}
              size={32}
              src={session.portraitUrl}
              preload
            />
          </IntentPrefetchLink>
        </Tooltip>
        <Button
          variant="bare"
          type="button"
          onClick={() => signOutAndLeave()}
          className={eyebrow({ font: 'inherit', weight: 'inherit', className: 'hover:text-text px-2 py-1 transition-colors' })}
        >
          Log out
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3">
      <AdminChip show={showAdminLink} />
      <AccountMenu session={session} />
    </div>
  );
}

export function LoginButton({ variant = 'menu' }: { variant?: 'menu' | 'flat' }) {
  const { session, isAdmin: showAdminLink, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex items-center gap-3">
        <Skeleton label="Loading account" className="size-8 rounded-full" />
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex items-center gap-3">
        <EveSignInButton />
        <LocalSyntheticPilotControl />
      </div>
    );
  }

  return <SignedInCluster variant={variant} session={session} showAdminLink={showAdminLink} />;
}
