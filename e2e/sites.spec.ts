import { expect, test } from '@playwright/test';

test('a scanner lookup opens a wave and returns from the guide with the same context', async ({ page }) => {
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

test('mobile resource search keeps prices visible while toggling defenders', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sites');
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  await search.fill('C320');
  const card = page.locator('[data-site-card="51"]');
  await card.getByText('Instrumental Core Reservoir').click();
  const prices = card.getByRole('table', { name: 'Site resources' });
  await expect(prices).toContainText('Fullerite-C320');
  await card.getByText('Defenders', { exact: true }).click();
  await expect(card.locator('[data-npc-name]').first()).toBeVisible();
  await expect(prices).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
