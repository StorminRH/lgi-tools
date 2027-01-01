'use client';

import { useEffect, useLayoutEffect, useMemo } from 'react';
import { ConvexProvider, ConvexProviderWithAuth, useConvexAuth } from 'convex/react';
import { convexClient } from '@/data/convex/client';
import { convexAuthStore } from '@/data/convex/convex-auth-store';
import { fetchConvexAccessToken } from '../auth-client';
import { SIGNED_IN_HINT_KEY } from '../signed-in-hint';
import { useAuth } from './AuthProvider';

function useAuthForConvex() {
  const { session, loading } = useAuth();
  const isAuthenticated = session !== null;

  // Warm only returning Atlas tabs. Better Auth still authorizes the mint
  // and Convex still waits for the actual session before authenticating.
  useEffect(() => {
    if (!loading) return;
    try {
      if (window.localStorage.getItem(SIGNED_IN_HINT_KEY)) void fetchConvexAccessToken();
    } catch {
      // Storage can be unavailable. The normal provider flow still runs.
    }
  }, [loading]);

  return useMemo(
    () => ({ isLoading: loading, isAuthenticated, fetchAccessToken: fetchConvexAccessToken }),
    [loading, isAuthenticated],
  );
}

function ConvexAuthPublisher() {
  const state = useConvexAuth();
  useLayoutEffect(() => {
    convexAuthStore.set(state);
  }, [state]);
  // A return to Atlas must wait for the new auth subscription.
  useLayoutEffect(() => () => convexAuthStore.set(convexAuthStore.serverValue), []);
  return null;
}

// Convex keeps its auth state in a context that changes as the session
// resolves, so the app renders beside ConvexProviderWithAuth rather than inside
// it and reads that state from convexAuthStore (see createClientStore). The
// auth provider renders first, so its effect sets the token before the app's
// queries subscribe, as it did when it wrapped them.
export function ConvexClientProvider({ children }: { children: React.ReactNode }) {
  if (convexClient === null) return <>{children}</>;
  return (
    <>
      <ConvexProviderWithAuth client={convexClient} useAuth={useAuthForConvex}>
        <ConvexAuthPublisher />
      </ConvexProviderWithAuth>
      <ConvexProvider client={convexClient}>{children}</ConvexProvider>
    </>
  );
}
