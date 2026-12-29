export const LOCAL_HTTPS_ORIGIN = 'https://localhost:3443';

// Next uses the forwarded scheme with its own listening port, even behind the local TLS listener.
export function isLocalHttpsBackend(url: URL): boolean {
  return process.env.NODE_ENV === 'development' && url.origin === 'https://localhost:3000';
}
