import { ConvexReactClient } from 'convex/react';
import { publicConvexUrl } from '@/config/public-env';

// The local HTTPS listener also carries the browser's Convex sync socket.
// Server calls, registered HTTP callbacks and hosted deployments keep their URL.
function browserDeployment() {
  const configured = publicConvexUrl();
  if (process.env.NODE_ENV === 'development' && typeof window !== 'undefined'
    && window.location.origin === 'https://localhost:3443'
    && /^http:\/\/(localhost|127\.0\.0\.1):3210\/?$/.test(configured ?? '')) {
    return 'https://localhost:3443/_local/convex';
  }
  return configured;
}

const url = browserDeployment();

const consoleLogger = {
  logVerbose(...args: unknown[]) {
    console.debug(...args);
  },
  log(...args: unknown[]) {
    console.log(...args);
  },
  warn(...args: unknown[]) {
    console.warn(...args);
  },
  error(...args: unknown[]) {
    console.error(...args);
  },
};

export const convexClient: ConvexReactClient | null = url
  ? new ConvexReactClient(url, { logger: consoleLogger, initialAuthTokenReuse: true })
  : null;
