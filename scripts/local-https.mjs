// A second, loopback-only origin for browsers. Next stays on :3000 for the
// registered HTTP EVE callback, Convex's issuer and the local profiling tools.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProxyServer } from 'httpxy';
import { localHost, localHttpsRoute, localRedirect } from './local-https-route.mjs';

function credentials(dir) {
  return {
    key: readFileSync(join(dir, 'localhost-key.pem')),
    cert: readFileSync(join(dir, 'localhost.pem')),
  };
}

function certificate() {
  if (existsSync('certificates/localhost.pem')) return credentials('certificates');
  const dir = mkdtempSync(join(tmpdir(), 'lgi-https-'));
  try {
    // No trust-store changes. Playwright accepts this temporary cert locally.
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost', '-keyout', join(dir, 'localhost-key.pem'),
      '-out', join(dir, 'localhost.pem'),
    ], { stdio: 'pipe' });
    console.log('Using a temporary self-signed certificate. See docs/principles/end-to-end-testing.md for local trust.');
    return credentials(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const next = createProxyServer({ target: 'http://127.0.0.1:3000', xfwd: true });
const convex = createProxyServer({ target: 'http://127.0.0.1:3210', changeOrigin: true });
const development = process.argv.includes('--dev');
const proxies = { next, convex };

// HSTS covers every port on a host. A trusted local certificate must not
// commit localhost:3000 (or other developers' services) to HTTPS for two years.
next.on('proxyRes', response => {
  delete response.headers['strict-transport-security'];
  if (response.headers.location) response.headers.location = localRedirect(response.headers.location);
});

const server = createServer(certificate(), (req, res) => {
  const route = localHttpsRoute(req, development);
  if (!route) return res.writeHead(403).end();
  const began = Date.now();
  proxies[route].web(req, res).catch(error => {
    console.error(`PROXYFAIL ${new Date().toISOString()} ${route} ${error?.code ?? ''} ${error?.message} after=${Date.now() - began}ms clientGone=${req.destroyed || res.destroyed} sent=${res.headersSent} rsc=${req.headers.rsc ?? ''} prefetch=${req.headers['next-router-prefetch'] ?? ''} ${req.method} ${req.url}`);
    if (res.headersSent) res.destroy();
    else res.writeHead(502).end();
  });
});

// Forward both Next hot reload and the local Convex sync socket.
server.on('upgrade', (req, socket, head) => {
  const route = localHttpsRoute(req, development);
  if (!route) return socket.destroy();
  proxies[route].ws(req, socket, {}, head).catch(() => socket.destroy());
});
server.listen(3443, '127.0.0.1', () => console.log(`Browser: https://${localHost}`));
