import { type Page, test } from '@playwright/test';
import { buildDemoBoard, DEMO_SKILL_CATALOG, FIXTURE_NOW } from '@/composition/board/demo-board';
import { resolveE2eStorageStatePath } from './identity';

const say = (...parts: unknown[]) => console.log('DIAG', ...parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))));

async function sitesProbe(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('lgi:pref:sites.view', JSON.stringify('table'));
    const nav = () => (window as unknown as { navigation?: { currentEntry?: { key: string }; activation?: { entry?: { key: string }; navigationType?: string } } }).navigation;
    const at = () => {
      const row = document.querySelector('[data-sites-row="21"]');
      return `${location.pathname}${location.search}${location.hash} y=${Math.round(scrollY)} finder=${document.querySelectorAll('[data-site-finder]').length} row=${row ? Math.round(row.getBoundingClientRect().top) + (row.hasAttribute('open') ? 'open' : '') : '-'}`;
    };
    const log = (what: string, more = '') => console.log(`P ${Math.round(performance.now())} ${what} | ${at()} ${more}`);
    log('document', `act=${nav()?.activation?.navigationType} key=${nav()?.activation?.entry?.key === nav()?.currentEntry?.key} state=${JSON.stringify(history.state)?.slice(0, 80)}`);
    window.addEventListener('popstate', (e) => log('popstate', `open=${e.state?.lgiOpenEntry} NA=${e.state?.__NA}`), true);
    window.addEventListener('pageshow', (e) => log('pageshow', `persisted=${e.persisted}`));
    window.addEventListener('pagehide', () => log('pagehide'));
    document.addEventListener('scroll', () => log('scroll'), true);
    const add = window.addEventListener.bind(window);
    window.addEventListener = ((t: string, f: EventListener, o: unknown) => {
      if (t === 'popstate') log('listen popstate', String(f).slice(0, 90).replace(/\s+/g, ' '));
      return add(t, f, o as AddEventListenerOptions);
    }) as typeof window.addEventListener;
    const stack = () => (new Error().stack ?? '').split('\n').slice(2, 7).map((l) => l.trim().replace(/https?:\/\/[^/]+/, '').slice(0, 90)).join(' < ');
    const wrap = (o: object, name: string, detail: (self: unknown, a: unknown[]) => string) => {
      const target = o as Record<string, (...a: unknown[]) => unknown>;
      const original = target[name]!;
      target[name] = function (this: unknown, ...a: unknown[]) {
        log(name, `${detail(this, a)} ${stack()}`);
        return original.apply(this, a);
      };
    };
    const el = (e: unknown) => (e as Element).tagName + ((e as Element).closest('[data-sites-row]')?.getAttribute('data-sites-row') ?? '');
    wrap(HTMLElement.prototype, 'focus', el);
    wrap(Element.prototype, 'scrollIntoView', el);
    wrap(window, 'scrollTo', (_, a) => JSON.stringify(a));
    wrap(History.prototype, 'replaceState', (_, a) => `${a[2]} open=${(a[0] as { lgiOpenEntry?: number })?.lgiOpenEntry} NA=${(a[0] as { __NA?: boolean })?.__NA}`);
    wrap(History.prototype, 'pushState', (_, a) => `${a[2]}`);
    const realFetch = window.fetch;
    window.fetch = (...a: Parameters<typeof fetch>) => { if (/_rsc/.test(String(a[0]))) { Error.stackTraceLimit = 40; log('fetch', `${String(a[0]).replace(location.origin, '')} ${(new Error().stack ?? '').split('\n').slice(2, 30).map((l) => l.trim().replace(/https?:\/\/[^/]+.*\/([^/]+)$/, '$1').slice(0, 70)).join(' < ')}`); } return realFetch(...a); };
    const realStop = Event.prototype.stopImmediatePropagation;
    Event.prototype.stopImmediatePropagation = function () { if (this.type === 'popstate') log('stopImmediatePropagation'); realStop.call(this); };
    const top = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
    Object.defineProperty(Element.prototype, 'scrollTop', { ...top, set(v) { if (this === document.documentElement) log('scrollTop=', `${v} ${stack()}`); top.set!.call(this, v); } });
  });
}

for (let i = 0; i < 3; i++) {
  test(`sites back ${i}`, { tag: '@webkit' }, async ({ page }, info) => {
    test.setTimeout(90_000);
    const lines: string[] = [];
    page.on('console', (m) => { if (m.text().startsWith('P ')) lines.push(m.text()); });
    page.on('request', (r) => { if (r.resourceType() === 'document' || r.headers().rsc) lines.push(`REQ ${r.resourceType()} ${r.url()} prefetch=${r.headers()['next-router-prefetch'] ?? r.headers()['next-router-segment-prefetch'] ?? ''}`); });
    await sitesProbe(page);
    await page.goto('/sites');
    const row = page.locator('[data-sites-row="21"]');
    await row.waitFor();
    await page.getByRole('searchbox', { name: 'Search sites' }).fill('Solar Cell');
    await row.locator('summary').first().click();
    await page.waitForURL('**/sites/21');
    await page.locator('[data-search-input]').filter({ visible: true }).fill('Instrumental Core Reservoir');
    await page.getByRole('option', { name: /Instrumental Core Reservoir/ }).click();
    await page.waitForURL('**/sites/51');
    await page.getByRole('link', { name: /Back to sites/ }).waitFor();
    await page.waitForFunction(() => (sessionStorage.getItem('lgi.sites.recent') ?? '').includes('51'));
    await page.evaluate(() => sessionStorage.removeItem('lgi.sites.recent'));
    lines.length = 0;
    await page.reload();
    await page.waitForFunction(() => sessionStorage.getItem('lgi.sites.recent') === '[51]');
    await page.waitForTimeout(2500);
    lines.push('--- goBack');
    await page.goBack();
    await page.locator('[data-sites-row="21"][open]').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(3000);
    const end = await page.evaluate(() => {
      const s = document.querySelector('[data-sites-row="21"] summary')!.getBoundingClientRect();
      const f = document.querySelector('[data-site-finder]')!.getBoundingClientRect();
      return { url: location.href, y: scrollY, top: s.top, bottom: s.bottom, finder: f.bottom, inner: innerHeight, height: document.documentElement.scrollHeight, focus: document.activeElement?.tagName, visible: s.top >= f.bottom - 1 && s.bottom <= innerHeight + 1 };
    });
    say(info.project.name, `sites ${i}`, end);
    for (const line of lines) say(info.project.name, i, line.slice(0, 1500));
  });
}

test.describe('board', () => {
  test.use({ storageState: resolveE2eStorageStatePath() });
  test('board loads', { tag: '@webkit' }, async ({ browser, contextOptions, storageState, baseURL }, info) => {
    test.setTimeout(420_000);
    const until = Date.now() + 150_000;
    let loads = 0;
    let stuck = 0;
    while (Date.now() < until && stuck < 2) {
      const context = await browser.newContext({ ...contextOptions, storageState, baseURL, ignoreHTTPSErrors: true });
      const page = await context.newPage();
      const lines: string[] = [];
      const t0 = Date.now();
      const add = (s: string) => lines.push(`${Date.now() - t0} ${s}`);
      page.on('console', (m) => add(`console ${m.type()} ${m.text().slice(0, 300)}`));
      page.on('pageerror', (e) => add(`pageerror ${String(e.stack ?? e).slice(0, 500)}`));
      page.on('request', (r) => { if (/\/api\/|document/.test(r.url() + r.resourceType())) add(`> ${r.method()} ${new URL(r.url()).pathname}`); });
      page.on('response', (r) => { if (/\/api\//.test(r.url())) void r.text().then((t) => add(`< ${r.status()} ${new URL(r.url()).pathname} ${t.length} ${/get-session/.test(r.url()) ? t.slice(0, 60).replace(/"token":"[^"]*/, '') : ''}`), () => add(`< ${r.status()} ${r.url()} body lost`)); });
      page.on('requestfailed', (r) => add(`x ${r.url().slice(0, 140)} ${r.failure()?.errorText}`));
      await page.clock.install({ time: FIXTURE_NOW });
      await page.route('**/api/account/board', (route) => route.fulfill({ json: buildDemoBoard(FIXTURE_NOW, 'full') }));
      await page.route('**/api/eve/skill-catalog', (route) => route.fulfill({ json: { groups: DEMO_SKILL_CATALOG } }));
      await page.goto('/');
      loads++;
      const ok = await page.getByRole('region', { name: 'Pilot overview' }).waitFor({ timeout: 12_000 }).then(() => true, () => false);
      if (!ok) {
        stuck++;
        const state = await page.evaluate(() => ({
          fold: document.querySelector('.signed-in-fold')?.outerHTML.slice(0, 220),
          main: document.querySelector('main')?.innerText.slice(0, 500),
          overview: document.querySelector('[aria-label="Pilot overview"]')?.outerHTML.slice(0, 200) ?? null,
          hiddenBy: (() => { let e = document.querySelector('[aria-label="Pilot overview"]'); while (e) { const c = getComputedStyle(e); if (c.display === 'none' || c.visibility === 'hidden' || (e as HTMLElement).inert || e.getAttribute('aria-hidden')) return e.outerHTML.slice(0, 200); e = e.parentElement; } return null; })(),
          transition: String((document as unknown as { activeViewTransition?: unknown }).activeViewTransition),
          ready: document.readyState, visibility: document.visibilityState,
        })).catch((e: unknown) => String(e));
        say(info.project.name, `STUCK load ${loads}`, state);
        for (const line of lines) say(info.project.name, line);
      }
      await context.close();
    }
    say(info.project.name, `board: ${stuck} stuck of ${loads}`);
  });
});
