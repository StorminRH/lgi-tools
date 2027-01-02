import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectInteractiveLink, expectTransition, recordTransitions } from './view-transitions';

const recentSites = (page: Page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem('lgi.sites.recent') ?? '[]'));

/** Opening a card opens its waves too unless the reader picks condensed. */
const keepWavesClosed = (page: Page) =>
  page.addInitScript(() => localStorage.setItem('lgi:pref:sites.detailMode', JSON.stringify('condensed')));

async function openTable(page: Page, path = '/sites') {
  await page.addInitScript(() => {
    if (!localStorage.getItem('lgi:pref:sites.view')) localStorage.setItem('lgi:pref:sites.view', JSON.stringify('table'));
  });
  await page.goto(path);
  await expect(page.locator('[data-sites-row="21"]')).toBeVisible();
}

test('a scanner lookup opens a wave and returns from the guide with the same context', async ({ page }) => {
  await keepWavesClosed(page);
  await page.goto('/sites');
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  await expect(search).toBeVisible();
  await search.evaluate(input => {
    const data = new DataTransfer();
    data.setData('text/plain', 'KWG-021\tCosmic Anomaly\tCombat Site\tSolar Cell\t100%');
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(search).toHaveValue('Solar Cell');
  await search.press('Enter');
  const card = page.locator('[data-site-card="21"]');
  const summary = card.locator('[data-wave-cues]').first();
  await expect(summary).toContainText('Emergent Preserver');
  await summary.click();
  await expect(summary).toBeHidden();
  const link = card.getByRole('link', { name: /View guide/ });
  const documents: string[] = [];
  page.on('request', request => {
    if (request.resourceType() === 'document') documents.push(request.url());
  });
  await link.click();
  await expect(page).toHaveURL(/\/sites\/21$/);
  const guide = page.locator('[data-presentation="standalone"]');
  await expect(guide.locator('details[open]')).toHaveCount(3);
  await guide.getByRole('button', { name: /Collapse all/ }).click();
  await expect(guide.locator('details[open]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(link).toBeFocused();
  await expect(search).toHaveValue('Solar Cell');
  await expect(card.locator('[data-npc-name]').first()).toBeVisible();
  await page.goForward();
  await page.getByRole('button', { name: /Back to sites/ }).click();
  await expect(link).toBeFocused();
  expect(documents).toEqual([]);
});

test('mobile resource search keeps prices visible while toggling defenders', { tag: '@touch' }, async ({ page, hasTouch }) => {
  await keepWavesClosed(page);
  if (!hasTouch) await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sites');
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  await search.fill('C320');
  await expect(page.locator('[data-site-finder] [role="status"]')).toHaveText('2 sites');
  const card = page.locator('[data-site-card="51"]');
  const title = card.getByText('Instrumental Core Reservoir');
  if (hasTouch) await title.tap();
  else await title.click();
  const prices = card.getByRole('table', { name: 'Site resources' });
  await expect(prices).toContainText('Fullerite-C320');
  const arrival = card.getByText('~20 min after warp-in');
  await expect(arrival).toBeVisible();
  await card.getByText('Defenders', { exact: true }).click();
  await expect(card.locator('[data-npc-name]').first()).toBeVisible();
  await expect(arrival).toBeVisible();
  await expect(prices).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('sorting the loaded table and going back keep the open row without a server navigation', async ({ page }) => {
  await openTable(page, '/sites?sort=name&dir=asc');
  const names = page.locator('[data-sites-row] [data-site-name]');
  const ascending = await names.allTextContents();
  expect(ascending).toEqual([...ascending].sort((a, b) => a.localeCompare(b, 'en')));
  const row = page.locator('[data-sites-row="21"]');
  await row.locator('summary').first().click();
  await expect(page).toHaveURL('/sites/21?sort=name&dir=asc');

  const requests: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (request.resourceType() === 'document' || (url.pathname.startsWith('/sites') && request.headers().rsc === '1')) {
      requests.push(url.pathname);
    }
  });
  await page.locator('.sortable-table-header').getByRole('link', { name: /Name/ }).click();
  await expect(page).toHaveURL('/sites/21?sort=name&dir=desc');
  await expect(names).toHaveText([...ascending].reverse());
  await expect(row).toHaveAttribute('open', '');
  await row.locator('summary').first().click();
  await expect(page).toHaveURL('/sites?sort=name&dir=desc');
  await expect(row).not.toHaveAttribute('open', '');
  await page.goBack();
  await expect(page).toHaveURL('/sites/21?sort=name&dir=asc');
  await expect(names).toHaveText(ascending);
  await expect(row).toHaveAttribute('open', '');

  // Forward closes the row Back opened, and only that one.
  const other = page.locator('[data-sites-row="51"]');
  await other.evaluate((details: HTMLDetailsElement) => { details.open = true; });
  await expect(page).toHaveURL('/sites/51?sort=name&dir=asc');
  await page.goForward();
  await expect(page).toHaveURL('/sites?sort=name&dir=desc');
  await expect(row).not.toHaveAttribute('open', '');
  await expect(other).toHaveAttribute('open', '');
  expect(requests).toEqual([]);
});

/**
 * A guide's document shows a stand-in link until its streamed one arrives.
 * Clicking before React has the link loads a new page, which drops the list.
 */
async function liveBackLink(page: Page) {
  const back = page.getByRole('link', { name: /Back to sites/ });
  await expectInteractiveLink(back);
  return back;
}

async function reloadGuideAboveRow(page: Page, cards = false) {
  await openTable(page, '/sites?sort=name&dir=asc');
  const row = page.locator('[data-sites-row="21"]');
  await row.locator('summary').first().click();
  await expect(page).toHaveURL('/sites/21?sort=name&dir=asc');
  await expect.poll(() => recentSites(page)).toEqual([21]);

  // Recreate the guide entry ahead of the row, then start a fresh document.
  await page.evaluate(cards => {
    history.pushState({ lgiSiteGuide: 21 }, '', location.href);
    sessionStorage.removeItem('lgi.sites.recent');
    if (cards) localStorage.setItem('lgi:pref:sites.view', JSON.stringify('cards'));
  }, cards);
  await page.reload();
  await expect(page.getByRole('link', { name: /Back to sites/ })).toBeVisible();
  await expect.poll(() => recentSites(page)).toEqual([21]);
  return row;
}

test('a reloaded guide returns to the same-path table row on repeated trips', { tag: '@webkit' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  const row = await reloadGuideAboveRow(page);
  await page.goBack();
  await expect(row).toHaveAttribute('open', '');
  await expect(page).toHaveURL('/sites/21?sort=name&dir=asc');
  await expectRevealed(row);
  await page.goForward();
  await expect(page.locator('[data-presentation="standalone"]').filter({ visible: true })).toBeVisible();
  await expect(page).toHaveURL('/sites/21?sort=name&dir=asc');
  await page.goBack();
  await expect(row).toHaveAttribute('open', '');
  await expect(page).toHaveURL('/sites/21?sort=name&dir=asc');
  await expectRevealed(row);
});

test('a reloaded guide discards its row return when cards are preferred', { tag: '@webkit' }, async ({ page }) => {
  await reloadGuideAboveRow(page, true);
  await page.goBack();
  await expect(page.locator('[data-site-card="21"]')).toBeVisible();
  await expect(page).toHaveURL('/sites?sort=name&dir=asc');
});

test('Back through a reloaded guide keeps the newer filter and original sort', { tag: '@webkit' }, async ({ page }) => {
  const row = await reloadGuideAboveRow(page);
  const back = await liveBackLink(page);
  await back.click();
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  await search.fill('C320');
  await expect(row).toBeHidden();
  await expect(page.locator('[data-sites-row="51"]')).toBeVisible();
  await page.goBack();
  await expect(back).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue('C320');
  await expect(row).toBeHidden();
  await expect(page.locator('[data-sites-row="51"]')).toBeVisible();
  await expect(page).toHaveURL('/sites?sort=name&dir=asc');
});

test('late Sites results stay closed after leaving an empty global search', {
  tag: ['@webkit', '@touch'],
}, async ({ page, hasTouch }) => {
  await page.addInitScript(() => localStorage.setItem('lgi:search:recents', JSON.stringify([
    { kind: 'site', id: 'site:21', label: 'Solar Cell', href: '/sites/21' },
  ])));
  await openTable(page);
  const release = Promise.withResolvers<void>();
  await page.route('**/api/sites', async route => {
    await release.promise;
    await route.continue();
  });
  const index = page.waitForResponse('**/api/sites');
  const header = page.locator('[data-search-input]').filter({ visible: true });
  const other = page.getByRole('searchbox', { name: 'Search sites' });
  const result = page.getByRole('option', { name: /Instrumental Core Reservoir/ });
  await header.focus();
  const recent = page.getByRole('option', { name: /Solar Cell/ });
  await expect(recent).toBeVisible();
  await header.fill('Instrumental Core Reservoir');
  await expect(recent).toBeHidden();
  await expect(header).toBeFocused();
  // Switching windows blurs the field without moving focus inside the page.
  await header.dispatchEvent('focusout');
  await expect(header).toHaveValue('Instrumental Core Reservoir');
  if (hasTouch) await other.tap();
  else await other.click();
  release.resolve();
  await (await index).finished();
  await expect(other).toBeFocused();
  await expect(header).toHaveValue('');
  await expect(result).toBeHidden();

  // The shared index still serves a deliberate return to the header.
  await header.fill('Instrumental Core Reservoir');
  await expect(result).toBeVisible();
  if (hasTouch) await result.tap();
  else {
    await header.press('ArrowDown');
    await header.press('Enter');
  }
  await expect(page).toHaveURL(/\/sites\/51$/);
});

async function openDifferentGuideFromTable(page: Page) {
  await openTable(page);
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  await search.fill('Solar Cell');
  const row = page.locator('[data-sites-row="21"]');
  await row.locator('summary').first().click();
  await expect(page).toHaveURL('/sites/21');
  await page.locator('[data-search-input]').filter({ visible: true }).fill('Instrumental Core Reservoir');
  await page.getByRole('option', { name: /Instrumental Core Reservoir/ }).click();
  await expect(page.getByRole('link', { name: /Back to sites/ })).toBeVisible();
  await expect(page).toHaveURL('/sites/51');
  await expect.poll(() => recentSites(page)).toContain(51);
  return { search, row };
}

test('Back from another guide in global search preserves the filtered table', { tag: '@webkit' }, async ({ page }) => {
  const { search, row } = await openDifferentGuideFromTable(page);
  const documents: string[] = [];
  page.on('request', request => {
    if (request.resourceType() === 'document') documents.push(request.url());
  });
  await page.goBack();
  await expect(search).toHaveValue('Solar Cell');
  await expect(row).toHaveAttribute('open', '');
  await expect(page).toHaveURL('/sites/21');
  expect(documents).toEqual([]);
});

test('Back from a reloaded global search guide restores the original table row', { tag: '@webkit' }, async ({ page }) => {
  const { row } = await openDifferentGuideFromTable(page);
  await page.evaluate(() => sessionStorage.removeItem('lgi.sites.recent'));
  await page.reload();
  await expect.poll(() => recentSites(page)).toEqual([51]);
  await expect(row).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL('/sites/21');
  await expect(row).toHaveAttribute('open', '');
  await expectRevealed(row);
  await page.goForward();
  await expect(page).toHaveURL('/sites/51');
  await expect(page.getByRole('link', { name: /Back to sites/ })).toBeVisible();
});

test('an opened table row joins Recent and gives up its address when a filter hides it', async ({ page }) => {
  await openTable(page, '/sites?sort=name&dir=asc');
  const row = page.locator('[data-sites-row="21"]');
  const summary = row.locator('summary').first();
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  const recent = page.getByRole('button', { name: 'Recent' });
  await expect(recent).toHaveCount(0);
  await summary.click();
  await expect(page).toHaveURL('/sites/21?sort=name&dir=asc');
  await expect(recent).toBeVisible();
  await page.locator('[data-sites-row="51"] > summary').click();
  await expect.poll(() => recentSites(page)).toEqual([51, 21]);

  // Nested waves and closing a row are not visits.
  const wave = row.locator('[data-pressure]').first();
  await wave.click();
  await expect(row.locator('details[open]')).toHaveCount(2);
  await wave.click();
  await expect(row.locator('details[open]')).toHaveCount(3);
  await summary.click();
  await expect(wave).toBeHidden();
  expect(await recentSites(page)).toEqual([51, 21]);

  // Hiding one row leaves another open row's address alone.
  await summary.click();
  await page.locator('[data-sites-row="51"] > summary').click();
  await page.locator('[data-sites-row="51"] > summary').click();
  await expect(page).toHaveURL('/sites/51?sort=name&dir=asc');
  await search.fill('C320');
  await expect(row).toBeHidden();
  await expect(page).toHaveURL('/sites/51?sort=name&dir=asc');
  await search.fill('');
  await summary.click();
  await expect(page).toHaveURL('/sites/51?sort=name&dir=asc');

  const hide = [
    () => search.fill('C320'),
    () => search.fill('no such site'),
    () => page.getByRole('group', { name: 'Filter by class' }).getByRole('button', { name: 'C6' }).click(),
    () => page.getByRole('group', { name: 'Filter by site type' }).getByRole('button', { name: /Ore/ }).click(),
  ];
  for (const filter of hide) {
    await summary.click();
    await expect(page).toHaveURL('/sites/21?sort=name&dir=asc');
    await filter();
    await expect(row).toBeHidden();
    await expect(page).toHaveURL('/sites?sort=name&dir=asc');
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(wave).toBeVisible();
    await summary.click();
    await expect(wave).toBeHidden();
  }
});

async function expectRevealed(item: Locator) {
  const summary = item.locator('summary').first();
  await expect(summary).toBeFocused();
  await expect.poll(() => summary.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const finder = document.querySelector('[data-site-finder]')!.getBoundingClientRect();
    return bounds.top >= finder.bottom - 1 && bounds.bottom <= innerHeight + 1;
  })).toBe(true);
}

test('a table row keeps its open waves through a filter, and Recent and Enter give it the address', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await openTable(page, '/sites?sort=name&dir=asc');
  const solar = page.locator('[data-sites-row="21"]');
  const reservoir = page.locator('[data-sites-row="51"]');
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  const openWaves = solar.locator('details[open]');
  await solar.locator('summary').first().click();
  await expect(openWaves).toHaveCount(3);
  await solar.locator('[data-pressure]').first().click();
  await expect(openWaves).toHaveCount(2);
  for (const text of ['C320', 'no such site']) {
    await search.fill(text);
    await expect(solar).toBeHidden();
    await search.fill('');
    await expect(solar).toHaveAttribute('open', '');
    await expect(openWaves).toHaveCount(2);
  }

  await reservoir.locator('summary').first().click();
  await expect(page).toHaveURL('/sites/51?sort=name&dir=asc');
  await page.getByRole('button', { name: 'Recent' }).click();
  await page.getByRole('menuitem', { name: 'Solar Cell' }).click();
  await expect(page).toHaveURL('/sites/21?sort=name&dir=asc');
  await expectRevealed(solar);
  expect(await recentSites(page)).toEqual([21, 51]);
  await reservoir.locator('summary').first().click();
  await expect(reservoir).not.toHaveAttribute('open');
  await expect(page).toHaveURL('/sites/21?sort=name&dir=asc');

  await search.fill('C320');
  await expect(page).toHaveURL('/sites?sort=name&dir=asc');
  await search.fill('Solar Cell');
  await search.press('Enter');
  await expect(page).toHaveURL('/sites/21?sort=name&dir=asc');
  await expect(openWaves).toHaveCount(2);
  await expectRevealed(solar);
});

for (const place of ['table', 'card'] as const) {
  test(`a resource search marks its match and puts it first in the ${place}`, async ({ page }) => {
    if (place === 'table') await openTable(page);
    else await page.goto('/sites');
    await page.getByRole('searchbox', { name: 'Search sites' }).fill('C320');
    const scope = page.locator('[data-sites-row="51"], [data-site-card="51"]');
    await scope.locator('summary').first().click();
    const names = scope.getByRole('table', { name: 'Site resources' }).getByRole('rowheader');
    await expect(names.first()).toHaveText('Fullerite-C320');
    await expect(names.first().locator('.text-isk')).toHaveCount(1);
    await expect(names.nth(1).locator('.text-isk')).toHaveCount(0);
  });
}

test('a card opens every wave with it by default, and the condensed detail mode leaves them closed', async ({ page }) => {
  await page.goto('/sites');
  const card = page.locator('[data-site-card="21"]');
  const openWaves = card.locator('.encounter-wave[open]');
  await card.locator('summary').first().click();
  await expect(openWaves).toHaveCount(3);
  await openWaves.first().locator('summary').click();
  await expect(openWaves).toHaveCount(2);

  await keepWavesClosed(page);
  await page.reload();
  await card.locator('summary').first().click();
  await expect(card.locator('.encounter-wave')).toHaveCount(3);
  await expect(openWaves).toHaveCount(0);
});

test('a card slides open and moves only the cards in its own column', { tag: '@webkit' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sites');
  const cards = page.locator('[data-card-grid]').first().locator('> *');
  await expect(page.locator('[data-stacked]').first()).toBeVisible();
  // A busy runner can paint fewer than four frames a second, so the usual slide could pass between two of them.
  await page.addStyleTag({ content: '[data-slide] { --slide: 1500ms linear !important; }' });
  const tops = () => cards.evaluateAll(all => all.slice(0, 6).map(card => Math.round(card.getBoundingClientRect().top)));
  const height = () => cards.nth(1).evaluate(card => card.getBoundingClientRect().height);
  const [before, closed] = [await tops(), await height()];
  expect(before[2]).toBe(before[3]);

  const heights = await cards.nth(1).evaluate(async card => {
    const seen: number[] = [];
    card.querySelector('summary')!.click();
    for (const start = performance.now(); performance.now() - start < 2500;) {
      await new Promise(requestAnimationFrame);
      seen.push(card.getBoundingClientRect().height);
    }
    return seen;
  });
  const open = heights.at(-1)!;
  expect(open).toBeGreaterThan(closed + 100);
  expect(heights.some(seen => seen > closed + 10 && seen < open - 10)).toBe(true);

  const after = await tops();
  expect([after[0], after[2], after[4]]).toEqual([before[0], before[2], before[4]]);
  expect(Math.abs(after[3]! - before[3]! - (open - closed))).toBeLessThanOrEqual(2);
  await cards.nth(1).locator('summary').first().click();
  await expect.poll(tops).toEqual(before);
});

test('Tab follows the sorted cards across both columns', { tag: '@webkit' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sites');
  const cards = page.locator('[data-stacked]').first().locator('> [data-site-card]');
  await expect(cards.nth(3)).toBeVisible();
  for (let i = 0; i < 3; i++) {
    const link = cards.nth(i).locator('[data-guide-link]');
    await link.focus();
    await page.keyboard.press('Tab');
    await expect(cards.nth(i + 1).locator('summary').first()).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    // WebKit can skip links in its default keyboard navigation mode.
    // In either mode the reverse step must return to the previous card.
    await expect(cards.nth(i).locator(':focus')).toHaveCount(1);
  }
});

test('a single column keeps the sort order and open waves when resized', { tag: '@webkit' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sites');
  const grid = page.locator('[data-stacked]').first();
  const cards = grid.locator('> [data-site-card]');
  const second = cards.nth(1);
  await second.locator('summary').first().click();
  await expect(second.locator('.encounter-wave[open]').first()).toBeVisible();
  const ids = () => cards.evaluateAll(all => all.map(card => card.getAttribute('data-site-card')));
  const before = await ids();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => cards.evaluateAll(all => {
    const tops = all.map(card => card.getBoundingClientRect().top);
    return tops.every((top, i) => !i || top > tops[i - 1]!);
  })).toBe(true);
  expect(await ids()).toEqual(before);
  await expect(second.locator('.encounter-wave[open]').first()).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(() => second.evaluate(card => card.getBoundingClientRect().left)).toBeGreaterThan(600);
  await expect(second.locator('.encounter-wave[open]').first()).toBeVisible();
});

test('an open wave folds its trigger line away without leaving space for it', async ({ page }) => {
  await page.goto('/sites/21');
  const header = page.locator('[data-presentation="standalone"] .encounter-wave > summary').first();
  const cues = header.locator('[data-wave-cues]');
  await expect(cues).toBeHidden();
  expect(await cues.evaluate(line => line.getBoundingClientRect().height)).toBe(0);
  await header.click();
  await expect(cues).toBeVisible();
  await expect(cues).toContainText('Emergent Preserver');
});

test('search forgives a typo and leaves loose matches out', { tag: '@webkit' }, async ({ page }) => {
  await page.goto('/sites');
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  const cards = page.locator('[data-site-card]');
  await search.fill('solr cel');
  await expect(page.locator('[data-site-card="21"]')).toBeVisible();
  await search.fill('Solar Cell');
  await expect(cards).toHaveCount(1);
  await search.fill('no such site');
  await expect(page.getByText('No matching sites.')).toBeVisible();
});

// Minor (52) holds C70 and C72; Ordinary (53) shares C72 and adds C84.
const SELL: Record<number, number> = { 62398: 30_000_000, 62403: 1_000, 62400: 20_000 };

/** Answers price requests from `sell`, each price good for five minutes, and lists the type ids asked for. While `down`, they fail. */
async function mockPrices(page: Page, beforeReply?: (typeIds: number[]) => Promise<void>) {
  const market = { requests: [] as number[][], sell: { ...SELL }, down: false };
  await page.route('**/api/market-prices/refresh', async route => {
    const { typeIds } = route.request().postDataJSON() as { typeIds: number[] };
    market.requests.push(typeIds);
    await beforeReply?.(typeIds);
    if (market.down) return route.fulfill({ status: 503, json: {} });
    const now = Date.now();
    await route.fulfill({ json: { prices: typeIds.map(typeId => ({
      typeId, bestBuy: 1, bestSell: market.sell[typeId] ?? 1, pct5Buy: null, pct5Sell: null, buyVolume: null, sellVolume: null,
      buyDepth: null, sellDepth: null, source: 'esi',
      updatedAt: new Date(now).toISOString(), staleAfter: new Date(now + 300_000).toISOString(),
    })) } });
  });
  // CI has no EVE item data, so nothing in its catalogue is live priced until marked here.
  await page.route('**/sites', async route => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes('\\"liveEligible\\":true')) return route.continue();
    await route.fulfill({ response, body: body.replaceAll('\\"liveEligible\\":false', '\\"liveEligible\\":true') });
  });
  return market;
}

/** Moves the page past the expiry of every price it holds, however long the test took to get here. */
async function expirePrices(page: Page) {
  await page.clock.setSystemTime(await page.evaluate(() => Date.now()) + 301_000);
}

async function sortByValue(page: Page) {
  await page.getByRole('combobox', { name: 'Sort sites' }).click();
  await page.getByRole('option', { name: 'Value' }).click();
}

const cardOrder = (page: Page) => page.locator('[data-site-card]').evaluateAll(cards =>
  cards.map(card => Number(card.getAttribute('data-site-card'))));

test('a finished price shows before a slower shared request, and Value sorts by what cards show', async ({ page }) => {
  const slow = Promise.withResolvers<void>();
  await mockPrices(page, async typeIds => {
    if (typeIds.includes(62398)) await slow.promise;
  });
  await page.goto('/sites');
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  await search.fill('Perimeter Reservoir');
  const minor = page.locator('[data-site-card="52"]');
  const ordinary = page.locator('[data-site-card="53"]');
  await minor.locator('summary').first().click();
  await minor.getByRole('table', { name: 'Site resources' }).scrollIntoViewIfNeeded();
  await ordinary.locator('summary').first().click();
  const prices = ordinary.getByRole('table', { name: 'Site resources' });
  await prices.scrollIntoViewIfNeeded();
  await expect(prices.getByRole('row', { name: /C84/ })).toContainText('120.0M');
  await expect(prices.getByRole('row', { name: /C72/ })).not.toContainText('12.0M');
  slow.resolve();
  await expect(prices.getByRole('row', { name: /C72/ })).toContainText('12.0M');
  await expect(minor.locator('summary').first()).toContainText('360.0B');

  await sortByValue(page);
  await expect.poll(async () => (await cardOrder(page)).filter(id => id === 52 || id === 53)).toEqual([52, 53]);
});

test('a refresh that finishes at once still waves its prices, with the new price showing', async ({ page }) => {
  await mockPrices(page);
  await page.goto('/sites');
  await page.getByRole('searchbox', { name: 'Search sites' }).fill('Minor Perimeter Reservoir');
  const minor = page.locator('[data-site-card="52"]');
  await minor.locator('summary').first().click();
  const price = minor.getByRole('row', { name: /C70/ }).locator('[data-price-state]');
  await price.scrollIntoViewIfNeeded();
  await expect(price.locator('.price-wave')).toHaveText('360.0B');
  await expect(price).toHaveAttribute('data-price-state', 'settled');
  await expect(price.locator('.price-wave')).toHaveCount(0);
  await expect(price).toHaveText('360.0B');
});

test('a price can be selected and copied while it waves and once it settles', async ({ page }) => {
  await mockPrices(page);
  await page.goto('/sites');
  await page.getByRole('searchbox', { name: 'Search sites' }).fill('Minor Perimeter Reservoir');
  const minor = page.locator('[data-site-card="52"]');
  await minor.locator('summary').first().click();
  const price = minor.getByRole('row', { name: /C70/ }).locator('[data-price-state]');
  await price.scrollIntoViewIfNeeded();
  await expect(price.locator('.price-wave')).toHaveText('360.0B');
  const dragAcross = async () => {
    // Pressing on text that is already selected would drag it instead.
    await page.evaluate(() => getSelection()!.removeAllRanges());
    const box = (await price.boundingBox())!;
    await page.mouse.move(box.x + 1, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    return page.evaluate(() => getSelection()!.toString().trim());
  };
  expect(await dragAcross()).toBe('360.0B');
  await expect(price.locator('.price-wave')).toHaveCount(0);
  // The wave ending leaves the selection alone, and the settled price selects the same way.
  expect(await page.evaluate(() => getSelection()!.toString().trim())).toBe('360.0B');
  // Without its flash, which starts larger than the price and would shrink away from the pointer.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await dragAcross()).toBe('360.0B');
});

test('a site widget too tall for its frame has a bar to drag, and takes no width for it', async ({ page }) => {
  await page.goto('/preview/widgets');
  const scroller = page.locator('[data-overlay-scroll]').last();
  const root = scroller.locator('..');
  const thumb = root.locator('[data-orientation="vertical"] > *');
  await expect(thumb).toBeVisible();
  expect(await scroller.evaluate(element => element.clientWidth === element.parentElement!.clientWidth)).toBe(true);
  const box = (await thumb.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 60, { steps: 4 });
  await page.mouse.up();
  expect(await scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(20);
});

test('a refreshed price survives a filter and a guide until it expires, without asking again', async ({ page }) => {
  const { requests } = await mockPrices(page);
  await page.goto('/sites');
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  await search.fill('Perimeter Reservoir');
  await sortByValue(page);
  const minor = page.locator('[data-site-card="52"]');
  const header = minor.locator('summary').first();
  await expect(header).not.toContainText('360.0B');
  const stored = await cardOrder(page);

  // Pricing the guide of a card that was never opened prices the card too.
  await minor.getByRole('link', { name: /View guide/ }).click();
  const guide = page.locator('[data-presentation="standalone"]');
  await guide.getByRole('table', { name: 'Site resources' }).scrollIntoViewIfNeeded();
  await expect(guide.locator('header')).toContainText('360.0B');
  await page.keyboard.press('Escape');
  await expect(header).toContainText('360.0B');
  expect((await cardOrder(page))[0]).toBe(52);

  const filterAway = async (meanwhile?: () => Promise<void>) => {
    await search.fill('Ordinary Perimeter');
    await expect(minor).toHaveCount(0);
    await meanwhile?.();
    await search.fill('Perimeter Reservoir');
  };
  await filterAway();
  await expect(header).toContainText('360.0B');
  expect((await cardOrder(page))[0]).toBe(52);
  await header.click();
  const row = minor.getByRole('row', { name: /C70/ });
  await expect(row).toContainText('360.0B');
  expect(requests).toHaveLength(1);

  // Past its expiry a card falls back to its stored price, and asks again only once it is opened.
  // The price expires while the card is away, since an open card in view may rightly ask for a new one.
  await filterAway(() => expirePrices(page));
  await expect(header).not.toContainText('360.0B');
  // Ordinary (53) never left the list, so it keeps the price it is showing.
  const others = (ids: number[]) => ids.filter(id => id !== 53);
  expect(others(await cardOrder(page))).toEqual(others(stored));
  expect(requests).toHaveLength(1);
  await header.click();
  await minor.getByRole('table', { name: 'Site resources' }).scrollIntoViewIfNeeded();
  await expect.poll(() => requests.length).toBe(2);
});

test('a card whose refresh fails after its price expired goes back to its stored price', async ({ page }) => {
  const market = await mockPrices(page);
  await page.goto('/sites');
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  await search.fill('Perimeter Reservoir');
  await sortByValue(page);
  const minor = page.locator('[data-site-card="52"]');
  const header = minor.locator('summary').first();
  const price = header.locator('[data-price-state="settled"] .price-text');
  await expect(page.locator('[data-site-finder] [role="status"]')).toHaveText('5 sites');
  await expect(price).toHaveText(/^[\d.]+[MB] ISK$/);
  const stored = { figure: (await price.textContent())!, order: await cardOrder(page) };
  await header.click();
  const row = minor.getByRole('row', { name: /C70/ });
  await row.scrollIntoViewIfNeeded();
  await expect(row).toContainText('360.0B');
  await search.fill('Ordinary Perimeter');
  await expect(minor).toHaveCount(0);
  await search.fill('Perimeter Reservoir');
  await expect(header).toContainText('360.0B');
  expect((await cardOrder(page))[0]).toBe(52);

  await expirePrices(page);
  market.down = true;
  await header.click();
  await row.scrollIntoViewIfNeeded();
  await expect.poll(() => market.requests.length).toBe(2);
  await expect(row.locator('[data-price-state]')).toHaveAttribute('data-price-state', 'settled');
  await expect(row).not.toContainText('360.0B');
  await expect(price).toHaveText(stored.figure);
  // Token (55) came back with a price it shares with Minor, so only the rest keep their order.
  const others = (ids: number[]) => ids.filter(id => id !== 55);
  expect(others(await cardOrder(page))).toEqual(others(stored.order));
});

test('a table row that expires while hidden checks its prices again once its resources are in view', async ({ page }) => {
  const market = await mockPrices(page);
  await openTable(page);
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  const minor = page.locator('[data-sites-row="52"]');
  const summary = minor.locator('summary').first();
  const row = minor.getByRole('row', { name: /C70/ });
  const expireWhileHidden = async () => {
    await search.fill('Ordinary Perimeter');
    await expect(minor).toBeHidden();
    await expirePrices(page);
    const asked = market.requests.length;
    await search.fill('Perimeter Reservoir');
    await expect(minor).toBeVisible();
    return asked;
  };
  await search.fill('Perimeter Reservoir');
  await summary.click();
  await row.scrollIntoViewIfNeeded();
  await expect(row).toContainText('360.0B');
  await minor.getByText('Defenders', { exact: true }).click();
  await expect(minor.locator('details[open]')).toHaveCount(0);

  // Back while still fresh: the same price, and nothing asked for.
  await search.fill('Ordinary Perimeter');
  await expect(minor).toBeHidden();
  await search.fill('Perimeter Reservoir');
  await expect(row).toContainText('360.0B');
  expect(market.requests).toHaveLength(1);

  market.sell[62398] = 40_000_000;
  await expireWhileHidden();
  await expect(row).toContainText('480.0B');
  expect(market.requests).toHaveLength(2);
  await expect(minor.locator('details[open]')).toHaveCount(0);

  market.down = true;
  await expireWhileHidden();
  await expect.poll(() => market.requests.length).toBe(3);
  await expect(row.locator('[data-price-state]')).toHaveAttribute('data-price-state', 'settled');
  await expect(row).not.toContainText(/\dB/);

  // A closed row asks for nothing when a filter clears, only when it is opened again.
  market.down = false;
  await summary.click();
  await expect(row).toBeHidden();
  const asked = await expireWhileHidden();
  await page.waitForTimeout(300);
  expect(market.requests).toHaveLength(asked);
  await summary.click();
  await row.scrollIntoViewIfNeeded();
  await expect(row).toContainText('480.0B');
  expect(market.requests).toHaveLength(asked + 1);
});

test('an interrupted table row asks again when the page is already scrolled into its resources', async ({ page }) => {
  let hold = true;
  const market = await mockPrices(page, () => (hold ? new Promise(() => {}) : Promise.resolve()));
  await page.setViewportSize({ width: 1280, height: 420 });
  await openTable(page);
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  const minor = page.locator('[data-sites-row="52"]');
  const row = minor.getByRole('row', { name: /C70/ });
  const price = row.locator('[data-price-state]');
  await search.fill('Perimeter Reservoir');
  await minor.locator('summary').first().click();
  await row.scrollIntoViewIfNeeded();
  await expect.poll(() => market.requests.length).toBe(1);
  await expect(price).toHaveAttribute('data-price-state', 'pending');

  await search.fill('Ordinary Perimeter');
  await expect(minor).toBeHidden();
  hold = false;
  await search.fill('Perimeter Reservoir');
  await expect(row).toBeVisible();
  expect(market.requests).toHaveLength(1);
  await expect(price).toHaveAttribute('data-price-state', 'settled');
  // One jump, so the top edge of the resources is never on screen.
  await minor.locator('.site-resources').evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top + 20));
  await expect(row).toContainText('360.0B');
  expect(market.requests).toHaveLength(2);
});

test('a table row hidden just as its resources come into view still asks once it is back', async ({ page }) => {
  // The browser reports what is in view a little late, so the report lands while the row is hidden.
  await page.addInitScript(() => {
    const Observer = window.IntersectionObserver;
    window.IntersectionObserver = class extends Observer {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super((entries, observer) => { setTimeout(() => callback(entries, observer), 300); }, options);
      }
    };
  });
  await mockPrices(page);
  await openTable(page);
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  const minor = page.locator('[data-sites-row="52"]');
  const row = minor.getByRole('row', { name: /C70/ });
  await search.fill('Perimeter Reservoir');
  await minor.locator('summary').first().click();
  await row.scrollIntoViewIfNeeded();
  await search.fill('Ordinary Perimeter');
  await expect(minor).toBeHidden();
  await page.waitForTimeout(500);
  await search.fill('Perimeter Reservoir');
  await row.scrollIntoViewIfNeeded();
  await expect(row).toContainText('360.0B');
});

test('a guide names the tab, and a link back to the list closes it', { tag: '@webkit' }, async ({ page }) => {
  await page.goto('/sites');
  // Exercise title and history on a filtered list. The animation test below
  // covers transitions and scroll restoration on the complete catalogue.
  await page.getByRole('searchbox', { name: 'Search sites' }).fill('Solar Cell');
  await expect(page.locator('[data-site-card]')).toHaveCount(1);
  const card = await stackedCard(page, 21);
  const list = 'Wormhole Sites — Live Jita Loot & Resource Values | LGI.tools';
  const guide = page.locator('[data-presentation="standalone"]').filter({ visible: true });
  const sitesLink = page.getByRole('link', { name: 'Wormhole Sites' }).first();
  await expect(page).toHaveTitle(list);
  await card.getByRole('link', { name: /View guide/ }).click();
  await expect(guide).toBeVisible();
  await expect(page).toHaveTitle('Solar Cell — C3 Combat | LGI.tools');
  await sitesLink.click();
  await expect(page).toHaveURL('/sites');
  await expect(guide).toHaveCount(0);
  await expect(card).toBeVisible();
  await expect(page).toHaveTitle(list);

  await card.getByRole('link', { name: /View guide/ }).click();
  await expect(guide).toBeVisible();
  await page.getByRole('link', { name: 'Industry Planner' }).first().click();
  await expect(page).toHaveURL(/\/industry/);
  await expect(page).not.toHaveTitle(/Solar Cell/);
  await sitesLink.click();
  await expect(page).toHaveURL('/sites');
  await expect(card).toBeVisible();
  await expect(guide).toHaveCount(0);
  await expect(page).toHaveTitle(list);

  // Back onto a guide's entry from another page opens it again, though this page heard no popstate.
  await page.goBack();
  await expect(page).toHaveURL(/\/industry/);
  await page.goBack();
  await expect(page).toHaveURL('/sites/21');
  await expect(guide).toBeVisible();
  await page.goBack();
  await expect(guide).toHaveCount(0);
  await expect(card.getByRole('link', { name: /View guide/ })).toBeFocused();
});

/** Moves the page so a closed card's foot is just inside the window, and reports where that left it. */
const footIntoView = (card: Locator) => card.evaluate(element => {
  window.scrollBy(0, element.getBoundingClientRect().bottom - innerHeight + 32);
  return window.scrollY;
});

/** Wait for React to position this card before scrolling or clicking it. */
async function stackedCard(page: Page, site: number) {
  const card = page.locator(`[data-stacked] > [data-site-card="${site}"]`);
  await card.waitFor();
  return card;
}

/** Opens the list in a short window, with `site`'s card still closed. */
async function shortList(page: Page, site: number) {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto('/sites');
  return stackedCard(page, site);
}

/** Site 21's card, still closed, with its foot just inside a short window, and where that left the page. */
async function cardAtFoot(page: Page) {
  const card = await shortList(page, 21);
  return { card, from: await footIntoView(card) };
}

for (const [motion, reducedMotion, css] of [
  ['its slide', 'no-preference', null],
  ['its slide but no fade', 'no-preference', '[data-slide] > :not(summary) { transition: none !important; }'],
  ['reduced motion', 'reduce', null],
] as const) {
  test(`opening a card at the foot of the screen scrolls its waves into view, with ${motion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    const { card, from } = await cardAtFoot(page);
    if (css) await page.addStyleTag({ content: css });
    await card.locator('summary').first().click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(from + 50);
    await expect(card.locator('[data-npc-name]').first()).toBeInViewport({ ratio: 1 });
  });
}

test('a card reopened while its prices flash scrolls into view without waiting for the flash', async ({ page }) => {
  const reply = Promise.withResolvers<void>();
  await mockPrices(page, () => reply.promise);
  const card = await shortList(page, 52);
  // A flash that outlasts the test and spills well past the card, whatever the fonts here.
  await page.addStyleTag({ content: `
    .price-flash { animation-duration: 60s; }
    .price-flash::before { animation: none; inset: -40px -18px; }
  ` });
  const summary = card.locator('summary').first();
  await summary.click();
  // Not by role, which would lose it while the card is closed.
  const price = card.locator('tr', { hasText: 'C70' }).locator('.price-live');
  await price.scrollIntoViewIfNeeded();
  await expect(price).toHaveAttribute('data-price-state', 'pending');
  await summary.click();
  reply.resolve();
  await expect(price).toHaveClass(/price-flash/);
  const content = card.locator('details > div').first();
  await expect.poll(() => content.evaluate(element => element.clientHeight)).toBe(0);

  const from = await footIntoView(card);
  await summary.click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(from + 50);
  await expect(price).toHaveClass(/price-flash/);
  expect(await content.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(1);
});

test('a card that opens under a reader who is scrolling leaves the page where they put it', async ({ page }) => {
  const { card, from } = await cardAtFoot(page);
  await card.locator('summary').first().evaluate((summary: HTMLElement) => {
    summary.click();
    summary.closest('details')!.addEventListener('toggle', () => setTimeout(() => window.scrollBy(0, 430), 100));
  });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(from + 200);
  await page.waitForTimeout(700);
  // The browser may nudge the page a little to hold the text still as the card settles.
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(from + 380);
});

test('a guide animates closed from its link, Escape and Back, and the list keeps its place', async ({ page }) => {
  await recordTransitions(page);
  await page.goto('/sites');
  const link = page.locator('[data-site-card="22"]').getByRole('link', { name: /View guide/ });
  await link.scrollIntoViewIfNeeded();
  const listTop = await page.evaluate(() => window.scrollY);
  expect(listTop).toBeGreaterThan(0);

  const closings = [
    () => page.getByRole('button', { name: /Back to sites/ }).click(),
    () => page.keyboard.press('Escape'),
    () => page.goBack(),
  ];
  for (const close of closings) {
    await link.click();
    await expectTransition(page, 'board-open');
    await close();
    // The closing guide must not jump to the list's scroll as it fades.
    await expectTransition(page, 'board-close', 0);
    await expect(link).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(listTop);
  }

  await page.goForward();
  await expectTransition(page, 'board-open', listTop);
  await page.goBack();
  await expectTransition(page, 'board-close', 0);
  expect(await page.evaluate(() => window.scrollY)).toBe(listTop);
});

test('a guide opened by its address animates back to the list and appears in Recent', async ({ page }) => {
  await recordTransitions(page);
  await page.goto('/sites/21');
  await (await liveBackLink(page)).click();
  await expectTransition(page, 'board-close');
  await expect(page.getByRole('searchbox', { name: 'Search sites' })).toBeVisible();
  await page.getByRole('button', { name: 'Recent' }).click();
  await expect(page.getByRole('menuitem', { name: 'Solar Cell' })).toBeVisible();
});

test('Recent reveals the heading of a tall card with its waves already open', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const card = await shortList(page, 44);
  await card.locator('summary').first().click();
  await expect(card.locator('[data-npc-group]').first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Recent' }).click();
  await page.getByRole('menuitem', { name: 'Forgotten Core Circuitry Disassembler' }).click();
  await expectRevealed(card);
});

test('Back from another page keeps the list where the browser restored it', async ({ page }) => {
  await page.goto('/sites');
  await expect(page.locator('[data-stacked]').first()).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: 2_200, behavior: 'instant' }));
  await page.getByRole('banner').getByRole('link', { name: 'Industry Planner' }).click();
  await expect(page).toHaveURL(/\/industry/);
  await expect(page.locator('[data-site-finder]')).toBeHidden();
  await page.goBack();
  await expect(page.locator('[data-site-finder]')).toBeVisible();
  // Longer than the wait that used to move it, so a late jump shows too.
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.scrollY)).toBe(2_200);
});

for (const view of ['cards', 'table'] as const) {
  test(`the ${view} view announces how many sites a search finds`, async ({ page }) => {
    if (view === 'table') await openTable(page);
    else await page.goto('/sites');
    const search = page.getByRole('searchbox', { name: 'Search sites' });
    const status = page.locator('[data-site-finder] [role="status"]');
    await expect(status).toHaveText(/^\d+ sites$/);
    await search.fill('Solar Cell');
    await expect(status).toHaveText('1 site');
    await search.fill('no such site');
    await expect(status).toHaveText('No matching sites');
  });
}

test('a closed card drops its active border and keeps its waves as they were', async ({ page }) => {
  await page.goto('/sites');
  const card = page.locator('[data-site-card="21"]');
  const border = () => card.evaluate((element) => getComputedStyle(element).borderTopColor);
  const resting = await border();
  const summary = card.locator('summary').first();
  await summary.click();
  await card.locator('.encounter-wave[open] summary').first().click();
  await expect(card.locator('.encounter-wave[open]')).toHaveCount(2);
  await page.mouse.move(0, 0);
  await expect.poll(border).not.toBe(resting);
  await summary.click();
  await page.mouse.move(0, 0);
  await expect(card.locator('.encounter-wave[open]')).toHaveCount(2);
  await expect.poll(border).toBe(resting);
});
