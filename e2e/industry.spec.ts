import { expect, test } from '@playwright/test';
import { expectInteractiveLink } from './view-transitions';

for (const focused of [true, false]) {
  test(`blueprint input typed before hydration survives with focus ${focused ? 'inside' : 'outside'} @webkit`, async ({ page }) => {
    const scripts = Promise.withResolvers<void>();
    await page.route(url => url.pathname.startsWith('/_next/static/') && url.pathname.endsWith('.js'), async route => {
      await scripts.promise;
      await route.continue();
    });
    await page.route(url => url.pathname.endsWith('/blueprints'), route => {
      const version = new URL(route.request().url()).pathname.split('/').at(-2);
      return route.fulfill({ json: { version, blueprints: [{ blueprintTypeId: 24699, productTypeId: 24698, name: 'Drake' }] } });
    });
    const field = page.getByLabel('Search for a blueprint', { exact: true });
    const option = page.getByRole('option', { name: /Drake/ });
    const loaded = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/blueprints'));
    try {
      await page.goto('/industry/planner', { waitUntil: 'commit' });
      await field.fill('Drake');
      if (!focused) await field.blur();
      await expect(field).toHaveValue('Drake');
    } finally {
      scripts.resolve();
    }
    await loaded;
    await expect(field).toHaveValue('Drake');
    if (focused) {
      await expect(option).toBeVisible();
      await field.press('Escape');
    } else {
      await expect(field).not.toBeFocused();
    }
    await expect(option).toBeHidden();
    await field.fill('Drak');
    await expect(option).toBeVisible();
  });
}

test('Industry tabs swap the workspace without blending the two page layouts @webkit', async ({ page }) => {
  await page.addInitScript(() => {
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = options => {
      const transition = start(options);
      void transition.ready.then(() => {
        if (!transition.types.has('industry-tab')) return;
        const overlapping = document.getAnimations().some(animation => {
          const pseudo = (animation.effect as KeyframeEffect | null)?.pseudoElement;
          return pseudo?.startsWith('::view-transition-old(') && !pseudo.includes('industry-tab-indicator');
        });
        document.documentElement.dataset.overlap = String(overlapping);
      }, () => undefined);
      return transition;
    };
  });
  await page.goto('/industry/planner');
  const documents: string[] = [];
  page.on('request', request => {
    if (request.resourceType() === 'document') documents.push(request.url());
  });
  const nav = page.getByRole('navigation', { name: 'Industry workspace sections' });
  for (const name of ['Profiles', 'Active jobs', 'Planner']) {
    await page.locator('html').evaluate(root => root.removeAttribute('data-overlap'));
    const tab = nav.getByRole('link', { name, exact: true });
    await expectInteractiveLink(tab);
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    expect(documents).toEqual([]);
    await expect(page.locator('html')).toHaveAttribute('data-overlap', 'false');
    await expect.poll(() => page.evaluate(() => document.documentElement.matches(':active-view-transition'))).toBe(false);
  }
  await expect(page.getByLabel('Search for a blueprint', { exact: true })).toBeVisible();
});
