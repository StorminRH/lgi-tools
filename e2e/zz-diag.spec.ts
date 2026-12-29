import { test } from '@playwright/test';

// Diagnostic only: which failed Next data request turns Back into a page load?
const say = (...parts: unknown[]) => console.log('DIAG', ...parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))));

for (const phase of ['none', 'link', 'back1', 'back2'] as const) {
  test(`forced 502 ${phase}`, { tag: '@webkit' }, async ({ page }, info) => {
    test.skip(info.repeatEachIndex > 0);
    const log: string[] = [];
    let now = 'start';
    page.on('request', (r) => { if (r.resourceType() === 'document' && r.frame() === page.mainFrame()) log.push(`${now}: DOCUMENT ${r.url().slice(22)}`); });
    page.on('console', (m) => { if (/RSC payload/.test(m.text())) log.push(`${now}: ${m.text().slice(0, 140)}`); });
    await page.route((url) => url.searchParams.has('_rsc'), async (route) => {
      const kind = route.request().headers()['next-router-prefetch'] ?? 'navigation';
      if (now !== 'start') log.push(`${now}: RSC ${kind} ${new URL(route.request().url()).pathname}${now === phase ? ' -> 502' : ''}`);
      if (now === phase) await route.fulfill({ status: 502, body: '' }); else await route.continue().catch(() => {});
    });
    await page.addInitScript(() => localStorage.setItem('lgi:pref:sites.view', JSON.stringify('table')));
    await page.goto('/sites?sort=name&dir=asc');
    const row = page.locator('[data-sites-row="21"]');
    await row.locator('summary').first().click();
    await page.waitForURL('**/sites/21?sort=name&dir=asc');
    await page.waitForTimeout(300);
    await page.evaluate(() => history.pushState({ lgiSiteGuide: 21 }, '', location.href));
    now = phase === 'link' ? 'link' : 'reload';
    await page.reload();
    const back = page.getByRole('link', { name: /Back to sites/ });
    await back.waitFor();
    await page.waitForTimeout(400);
    now = 'link';
    await back.click();
    const search = page.getByRole('searchbox', { name: 'Search sites' });
    await search.fill('C320');
    await page.waitForTimeout(500);
    now = 'back1';
    await page.goBack();
    await back.waitFor();
    now = 'back2';
    await page.goBack();
    await page.waitForTimeout(3000);
    say(info.project.name, `forced ${phase}`, { search: await search.inputValue({ timeout: 2000 }).catch(() => 'none'), url: page.url().slice(22) });
    for (const line of log) say('   ', line);
  });
}
