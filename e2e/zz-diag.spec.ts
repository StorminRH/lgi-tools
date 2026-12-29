import { type Page, test } from '@playwright/test';

// Diagnostic only: when is the guide's link live, and where does the row's focus go?
const say = (...parts: unknown[]) => console.log('DIAG', ...parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))));
const recent = (page: Page) => page.waitForFunction(() => /21/.test(sessionStorage.getItem('lgi.sites.recent') ?? ''), undefined, { polling: 5 });

async function reloadGuide(page: Page, fixed: boolean) {
  await page.addInitScript((on) => { localStorage.setItem('lgi:pref:sites.view', JSON.stringify('table')); localStorage.setItem('diag:new', on ? '1' : '0'); }, fixed);
  await page.goto('/sites?sort=name&dir=asc');
  await page.locator('[data-sites-row="21"]').locator('summary').first().click();
  await page.waitForURL('**/sites/21?sort=name&dir=asc');
  await recent(page);
  await page.evaluate(() => { history.pushState({ lgiSiteGuide: 21 }, '', location.href); sessionStorage.removeItem('lgi.sites.recent'); });
  await page.reload();
  await recent(page);
}

for (const kind of ['link', 'trip'] as const) for (const fixed of [false, true]) {
  test(`${kind} ${fixed ? 'new' : 'old'}`, { tag: '@webkit' }, async ({ browser }, info) => {
    test.setTimeout(200_000);
    const until = Date.now() + (kind === 'link' ? 60_000 : 80_000);
    const tally: Record<string, number> = {};
    let shown = 0;
    while (Date.now() < until) {
      const context = await browser.newContext({ ...info.project.use, storageState: undefined, viewport: { width: 1280, height: 500 } });
      const page = await context.newPage();
      const log: string[] = [];
      let result = '';
      page.on('console', (m) => { if (m.text().startsWith('P ')) log.push(m.text()); });
      page.on('request', (r) => { if (r.resourceType() === 'document' && r.frame() === page.mainFrame()) log.push('DOCUMENT ' + r.url().slice(22)); });
      try {
        await reloadGuide(page, fixed);
        const row = page.locator('[data-sites-row="21"]');
        log.length = 0;
        if (kind === 'link') {
          const link = page.getByRole('link', { name: /Back to sites/ });
          const live = () => link.evaluate((e) => Object.keys(e).some((k) => k.startsWith('__reactProps$')));
          const before = await live();
          if (fixed) while (!(await live())) await page.waitForTimeout(5);
          await page.getByRole('link', { name: /Back to sites/ }).click();
          await page.getByRole('searchbox', { name: 'Search sites' }).waitFor();
          await page.waitForTimeout(200);
          result = `live at first=${before} documents=${log.filter((l) => l.startsWith('DOCUMENT')).length}`;
        } else {
          const guide = page.locator('[data-presentation="standalone"]').filter({ visible: true });
          const focused = () => page.waitForFunction(() => document.activeElement?.closest('[data-sites-row="21"]'), undefined, { timeout: 2500 }).then(() => true, () => false);
          await page.waitForTimeout(1500); // let Next preload /sites
          await page.goBack();
          const first = await focused();
          log.push('--- forward');
          await page.waitForTimeout(Math.random() < 0.5 ? 0 : 800);
          await page.goForward();
          await guide.waitFor();
          const open = await row.getAttribute('open', { timeout: 500 }).then((v) => v !== null, () => 'gone').catch(() => 'gone');
          log.push(`--- back, row open=${open}`);
          await page.goBack();
          const second = await focused();
          const inView = await row.locator('summary').first().evaluate((e) => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }, undefined, { timeout: 500 }).catch(() => 'none');
          result = `first=${first} openAfterForward=${open} second=${second} inView=${inView}`;
        }
      } catch (error) { result = 'error ' + String(error).split('\n')[0]!.slice(0, 90); }
      tally[result] = (tally[result] ?? 0) + 1;
      if (tally[result] === 1 && shown++ < 6) { say(info.project.name, kind, fixed ? 'new' : 'old', result); for (const line of log.slice(0, 30)) say('   ', line); }
      await context.close();
    }
    say(`RESULT ${info.project.name} ${kind} ${fixed ? 'new' : 'old'}`, tally);
  });
}
