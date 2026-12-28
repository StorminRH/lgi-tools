import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { buildDemoBoard, DEMO_SKILL_CATALOG, FIXTURE_NOW } from '@/composition/board/demo-board';
import { E2E_CHARACTER_ID, E2E_CHARACTER_NAME, E2E_USER_ID } from './identity';

test.beforeEach(async ({ page }) => {
  const session = await page.request.get('/api/auth/get-session');
  expect(session.ok()).toBe(true);
  expect((await session.json())?.user?.id).toBe(E2E_USER_ID);
});

async function capture(page: Page, region: Locator, name: string) {
  await expect(region).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(region).toHaveScreenshot(name + '.png', {
    animations: 'disabled',
    // Avoid inline caret styles on inputs React may still be hydrating.
    caret: 'initial',
    stylePath: resolve('e2e/migration.css'),
  });
}

test('account overview, offline pilot, training and restricted pilot', async ({ page }) => {
  await page.clock.setFixedTime(FIXTURE_NOW);
  const board = buildDemoBoard(FIXTURE_NOW, 'full');
  await page.route('**/api/account/board', route => route.fulfill({ json: board }));
  await page.route('**/api/eve/skill-catalog', route => route.fulfill({ json: { groups: DEMO_SKILL_CATALOG } }));
  await page.goto('/');
  const overview = page.getByRole('region', { name: 'Pilot overview' });
  await expect(overview).toContainText('7.75B');
  // Chromium can round the industry figures' vertical position by one pixel.
  // Check their exact values separately from the net worth chart.
  const industry = overview.locator('section').filter({ hasText: 'Open jobs' });
  await expect(industry.locator('dt')).toHaveText(['Active', 'Ready', 'Slots']);
  await expect(industry.locator('dd')).toHaveText(['4', '2', '6/20']);
  await capture(page, overview.locator('section').filter({ hasText: 'Wealth' }).first(), 'wealth');
  const pilot = page.locator('[data-pilot-id="9900000002"]');
  await expect(pilot).toContainText('Medium Drone Operation');
  await expect(pilot).toContainText('Tama');
  await pilot.click();
  const sheet = page.getByRole('article', { name: 'Kessa Draymoor character sheet' });
  await capture(page, sheet, 'skills');
  await page.keyboard.press('Escape');
  await page.locator('[data-pilot-id="9900000004"]').click();
  await expect(page.getByText(/Reconnect Ilyana Mirek to add wallet/).first()).toBeVisible();
});

test('search the installed SDE, open a blueprint and check jobs and structures', async ({ page }) => {
  await page.goto('/industry/planner');
  const search = page.getByPlaceholder('Search for a blueprint');
  await search.fill('Rifter');
  await page.getByRole('option', { name: /Rifter/ }).first().click();
  await expect(page).toHaveURL('/industry/691');
  const blueprint = page.locator('aside[aria-label="Blueprint"]');
  await expect(blueprint).toContainText('Rifter');
  await capture(page, blueprint.locator(':scope > div').first(), 'rifter');
  await page.goto('/industry/jobs');
  const jobs = page.getByRole('region', { name: 'Personal jobs' });
  await expect(jobs).toContainText('Nothing synced for this character');
  await expect(page.getByRole('button', { name: 'Grant corp jobs access' })).toBeVisible();
  await capture(page, jobs, 'jobs');
  await page.goto('/industry?panel=structures');
  await capture(page, page.getByRole('dialog', { name: 'Structures' }), 'structures');
});

test('synthetic pilot can create a private Atlas map on local Convex', async ({ page }) => {
  await page.goto('/atlas');
  await page.getByRole('button', { name: 'New map' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByPlaceholder('Home chain').fill('Migration baseline');
  await dialog.getByRole('button', { name: E2E_CHARACTER_NAME }).click();
  await capture(page, dialog, 'atlas');
  await dialog.getByRole('button', { name: 'Create map' }).click();
  await expect(page.locator('[data-map-canvas]')).toBeVisible();
  await expect(page.getByText('Migration baseline', { exact: true }).first()).toBeVisible();
});

test('site detail shows installed Dogma data', async ({ page }) => {
  await page.goto('/sites/51');
  const name = page.locator('[data-npc-name]').first();
  await expect(name).toContainText('Sleepless Sentinel');
  // The server renders an auto-width column. Wait for NpcNameColScope to
  // measure its text before comparing the positions of the EWAR pills.
  await expect.poll(() => name.evaluate(element =>
    getComputedStyle(element).getPropertyValue('--npc-name-col').trim(),
  )).toMatch(/^\d+px$/);
  await capture(page, name.locator('..'), 'sentinel');
  const response = await page.request.get('/api/sites/51');
  expect(response.ok()).toBe(true);
  expect(await response.json()).toMatchObject({
    name: 'Instrumental Core Reservoir',
    waves: [{ dpsTotal: 1859, alphaTotal: 22982, ehpTotal: 590857 }],
  });
});

test('loading, unavailable and retry with a populated board', async ({ page }) => {
  await page.clock.setFixedTime(FIXTURE_NOW);
  let failed = true;
  const gate = Promise.withResolvers<void>();
  await page.route('**/api/eve/skill-catalog', route => route.fulfill({ json: { groups: DEMO_SKILL_CATALOG } }));
  await page.route('**/api/account/board', async route => {
    await gate.promise;
    if (failed) return route.fulfill({ status: 503 });
    return route.fulfill({ json: buildDemoBoard(FIXTURE_NOW, 'full') });
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  try {
    await expect(page.getByRole('status', { name: 'Loading your characters' })).toBeVisible();
  } finally {
    gate.resolve();
  }
  const retry = page.getByRole('button', { name: 'Retry loading your characters' });
  await expect(retry).toBeVisible();
  failed = false;
  await retry.click();
  await expect(page.getByRole('region', { name: 'Pilot overview' })).toContainText('7.75B');
});

test('guest isolation and empty inventory for the tokenless pilot', async ({ page, playwright, baseURL }) => {
  if (!baseURL) throw new Error('Configure a local baseURL for the pilot suite.');
  const guest = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    const response = await guest.get('/api/account/board');
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ characters: [], history: [], skillCatalog: [], refreshing: false });
  } finally {
    await guest.dispose();
  }
  const board = await page.request.get('/api/account/board');
  expect(board.status()).toBe(200);
  expect(await board.json()).toMatchObject({
    characters: [{
      characterId: E2E_CHARACTER_ID, name: E2E_CHARACTER_NAME,
      skills: { state: 'reconnect' }, wallet: { state: 'reconnect' },
      status: { state: 'reconnect' }, industry: { state: 'reconnect' },
    }],
  });
  const headers = { Origin: new URL(baseURL).origin };
  const assets = await page.request.post('/api/industry/owned-assets', { headers, data: { typeIds: [34, 587] } });
  const prints = await page.request.post('/api/industry/owned-blueprints', { headers, data: { blueprintTypeIds: [691] } });
  expect(assets.status()).toBe(200);
  expect(prints.status()).toBe(200);
  expect(await assets.json()).toEqual({ assets: [], refreshing: false });
  expect(await prints.json()).toEqual({ blueprints: [], refreshing: false });
});

test('Atlas resolves the SDE version to immutable, connected universe assets', async ({ page }) => {
  const manifest = await page.request.get('/api/universe/assets');
  expect(manifest.headers()['cache-control']).toContain('no-store');
  const { version } = await manifest.json();
  async function asset(name: string) {
    const response = await page.request.get('/api/universe/assets/' + encodeURIComponent(version) + '/' + name);
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toContain('immutable');
    const data = await response.json();
    expect(data.version).toBe(version);
    return data;
  }
  expect((await asset('systems')).systems).toContainEqual(expect.objectContaining({ name: 'Jita', id: 30000142 }));
  expect((await asset('adjacency')).adjacency).toContainEqual([30000142, expect.arrayContaining([30000144])]);
  expect((await asset('wormholes')).types).toContainEqual(expect.objectContaining({ code: 'B274', targetClass: 7 }));
});

// Keep routing off here. Interception disables Chromium's HTTP cache.
// Save only aggregate measurements, never request URLs, headers or bodies.
test('Sites cold and warm browser navigation', async ({ page }, info) => {
  await page.request.get('/sites/51'); // Exclude Next's first route compilation.
  const samples = [];
  for (const visit of ['cold', 'warm']) {
    // CDP counters can reset on navigation. Each target starts blank and
    // navigates exactly once, sharing only the context's cookies and cache.
    const tab = visit === 'cold' ? await page.context().newPage() : page;
    const cdp = await tab.context().newCDPSession(tab);
    await cdp.send('Performance.enable');
    await tab.goto('/sites/51', { waitUntil: 'load' });
    await expect(tab.locator('[data-npc-name]').first()).toContainText('Sleepless Sentinel');
    await expect(tab.getByRole('button', { name: /^Tranquility/ })).toBeVisible();
    const { metrics } = await cdp.send('Performance.getMetrics');
    const script = Math.round(metrics.find(metric => metric.name === 'ScriptDuration')!.value * 1000);
    expect(script).toBeGreaterThan(0);
    const navigation = await tab.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      const local = [nav, ...resources.filter(entry => new URL(entry.name).origin === location.origin)];
      return {
        ttfbMs: Math.round(nav.responseStart),
        firstContentfulPaintMs: Math.round(performance.getEntriesByName('first-contentful-paint')[0]!.startTime),
        domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd),
        readyMs: Math.round(performance.now()),
        entries: local.length,
        transferBytes: local.reduce((total, entry) => total + entry.transferSize, 0),
        decodedBytes: local.reduce((total, entry) => total + entry.decodedBodySize, 0),
      };
    });
    samples.push({ visit, ...navigation, scriptMs: script });
    if (visit === 'cold') await tab.close();
  }
  await writeFile(info.outputPath('navigation.json'), JSON.stringify(samples, null, 2));
});

test('status shows the installed static data build', async ({ page }) => {
  await page.goto('/sites/51');
  await page.getByRole('button', { name: /^Tranquility/ }).click();
  await expect(page.getByText('Static data', { exact: true })).toBeVisible();
  const manifest = await page.request.get('/api/universe/assets');
  const { version } = await manifest.json();
  await expect(page.getByText(version.split('+')[0], { exact: false }).first()).toBeVisible();
});
