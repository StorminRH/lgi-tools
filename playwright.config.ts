import { defineConfig, devices } from '@playwright/test';
import { isLoopbackHostname } from './scripts/loopback.mjs';

const localHttps = 'https://localhost:3443';
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? localHttps;
const local = isLoopbackHostname(new URL(baseURL).hostname);
const useLocalCert = new URL(baseURL).origin === localHttps;
const isCi = Boolean(process.env.CI);

const next = {
  command: isCi ? 'pnpm start -H 127.0.0.1' : 'pnpm dev:http',
  url: useLocalCert ? 'http://localhost:3000' : baseURL,
  reuseExistingServer: !isCi,
  timeout: 120_000,
};
const https = {
  command: isCi ? 'node scripts/local-https.mjs' : 'node scripts/local-https.mjs --dev',
  url: localHttps,
  ignoreHTTPSErrors: true,
  reuseExistingServer: !isCi,
};

// Remote runs use the supplied origin and its normal certificate checks.
// Keep Vercel bypass headers out of global options and third-party requests.
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  forbidOnly: isCi,
  retries: 0,
  workers: 1,
  outputDir: 'test-results',
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-report.json' }]],
  use: {
    baseURL,
    ignoreHTTPSErrors: useLocalCert,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'off',
  },
  webServer: local ? (useLocalCert ? [next, https] : next) : undefined,
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    {
      name: 'webkit',
      use: devices['Desktop Safari'],
      // CI draws WebKit in software, a few frames a second, so a journey with several transitions needs longer.
      timeout: 60_000,
      grep: /smoke\.spec|home-board\.spec|atlas-reveal\.spec|@webkit/,
    },
    {
      name: 'iphone',
      use: devices['iPhone 13'],
      grep: /@touch|the board fits a phone/,
    },
  ],
});
