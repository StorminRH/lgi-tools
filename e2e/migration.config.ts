import { defineConfig } from '@playwright/test';
import { resolve } from 'node:path';
import { DEFAULT_STORAGE_STATE_PATH } from './identity';

// Deliberately separate from hosted smoke tests. Only the reserved local pilot
// may create a disposable Atlas map. Never inherit a remote URL or login.
export default defineConfig({
  testDir: '.',
  testMatch: 'migration.baseline.ts',
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 25_000 },
  outputDir: '../test-results/migration',
  snapshotPathTemplate: '{testDir}/migration-snapshots/{arg}{ext}',
  reporter: 'list',
  use: {
    actionTimeout: 20000,
    baseURL: 'http://localhost:3000',
    storageState: resolve(DEFAULT_STORAGE_STATE_PATH),
    viewport: { width: 1440, height: 960 },
    timezoneId: 'UTC',
    locale: 'en-US',
    reducedMotion: 'reduce',
    launchOptions: { executablePath: process.env.BASELINE_CHROMIUM },
    trace: 'off',
    video: 'off',
  },
});
