export const localHost = 'localhost:3443';

// Next builds absolute form redirects with the forwarded scheme but its own port.
// Leave the registered HTTP OAuth callback and external redirects alone.
export function localRedirect(location) {
  return location.replace(/^https:\/\/localhost:3000\//, `https://${localHost}/`);
}

/** Select one of two fixed loopback targets. Never forward app cookies to Convex. */
export function localHttpsRoute(req, development) {
  const { headers } = req;
  if (headers.host !== localHost) return null;
  // Let the proxy supply the actual TLS scheme, client and host.
  for (const key of Object.keys(headers)) {
    if (key.startsWith('x-forwarded-')) delete headers[key];
  }
  if (!req.url.startsWith('/_local/convex/api/')) return 'next';
  if (!development || headers.origin !== `https://${localHost}`) return null;
  req.url = req.url.slice('/_local/convex'.length);
  delete headers.cookie;
  return 'convex';
}
