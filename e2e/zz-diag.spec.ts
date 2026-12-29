import { type Page, test } from '@playwright/test';

const say = (...parts: unknown[]) => console.log('DIAG', ...parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))));
type Pace = 'plain' | 'throttled' | 'instant' | 'held';

async function journey(page: Page, old: boolean, pace: Pace, log: string[]) {
  page.on('console', (m) => { if (m.text().startsWith('P ')) log.push(m.text()); });
  page.on('request', (r) => { if (r.resourceType() === 'document' && r.frame() === page.mainFrame()) log.push('DOCUMENT ' + r.url().slice(22)); });
  await page.addInitScript((old) => {
    localStorage.setItem('lgi:pref:sites.view', JSON.stringify('table'));
    localStorage.setItem('diag:old', old ? '1' : '0');
    window.addEventListener('popstate', (e) => console.log(`P ${Math.round(performance.now())} popstate ${location.pathname} open=${e.state?.lgiOpenEntry} guide=${e.state?.lgiSiteGuide}`), true);
    const post = MessagePort.prototype.postMessage;
    const w = window as unknown as { hold?: boolean };
    MessagePort.prototype.postMessage = function (this: MessagePort, ...a: unknown[]) {
      const send = () => (post as (...x: unknown[]) => void).apply(this, a);
      if (w.hold) setTimeout(send, 600); else send();
    } as typeof post;
  }, old);
  await page.goto('/sites?sort=name&dir=asc');
  const row = page.locator('[data-sites-row="21"]');
  await row.locator('summary').first().click();
  await page.waitForURL('**/sites/21?sort=name&dir=asc');
  await page.waitForTimeout(300);
  await page.evaluate(() => history.pushState({ lgiSiteGuide: 21 }, '', location.href));
  await page.reload();
  const back = page.getByRole('link', { name: /Back to sites/ });
  await back.waitFor();
  await page.waitForTimeout(300);
  await back.click();
  const search = page.getByRole('searchbox', { name: 'Search sites' });
  await search.fill('C320');
  await row.waitFor({ state: 'hidden' });
  await page.locator('[data-sites-row="51"]').waitFor();
  log.length = 0;
  if (pace === 'throttled') await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 6 });
  if (pace === 'plain' || pace === 'throttled') {
    await page.goBack();
    await back.waitFor();
    await page.goBack();
  } else {
    await page.evaluate((hold) => {
      const w = window as unknown as { hold?: boolean };
      w.hold = hold;
      let done = false;
      new MutationObserver(() => {
        if (done || ![...document.querySelectorAll('a')].some((a) => /Back to sites/.test(a.textContent) && a.checkVisibility())) return;
        done = true;
        console.log(`P ${Math.round(performance.now())} guide shown`);
        setTimeout(() => { w.hold = false; }, 200);
        history.back();
      }).observe(document, { subtree: true, childList: true, attributes: true });
      history.back();
    }, pace === 'held');
  }
  await page.waitForTimeout(pace === 'throttled' ? 4000 : 2000);
  const value = await search.inputValue({ timeout: 3000 }).catch(() => 'none');
  const rest = { value, row51: await page.locator('[data-sites-row="51"]').isVisible(), row21: await row.isVisible(), url: page.url().slice(22) };
  return { good: value === 'C320' && rest.row51 && !rest.row21 && rest.url === '/sites?sort=name&dir=asc', rest };
}

for (const pace of ['held', 'instant', 'throttled', 'plain'] as Pace[]) {
  for (const old of [true, false]) {
    test(`double back ${pace} ${old ? 'old' : 'new'}`, { tag: '@webkit' }, async ({ browser }, info) => {
      const engine = info.project.name;
      test.skip(pace === 'throttled' && engine !== 'chromium');
      test.setTimeout(200_000);
      const until = Date.now() + (pace === 'plain' ? 110_000 : 50_000);
      let n = 0, bad = 0, errors = 0;
      while (Date.now() < until) {
        const context = await browser.newContext({ ...info.project.use, storageState: undefined, baseURL: info.project.use.baseURL });
        const log: string[] = [];
        try {
          const { good, rest } = await journey(await context.newPage(), old, pace, log);
          n++;
          if (!good) bad++;
          if ((!good && bad <= 3) || n === 1) { say(engine, pace, old ? 'old' : 'new', good ? 'ok' : 'LOST', rest); for (const line of log) say('   ', line); }
        } catch (error) { errors++; say(engine, pace, old ? 'old' : 'new', 'error', String(error).split('\n')[0]!); }
        await context.close();
      }
      say(`RESULT ${engine} ${pace} ${old ? 'old' : 'new'}: ${bad} lost of ${n}, ${errors} errors`);
    });
  }
}
