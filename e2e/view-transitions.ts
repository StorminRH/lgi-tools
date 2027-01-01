import { expect, type Locator, type Page } from '@playwright/test';

// A server-rendered anchor can accept a click before the router is ready.
// Wait for its event handlers when the test specifically needs a client transition.
export async function expectInteractiveLink(link: Locator) {
  await expect.poll(() => link.evaluate(node => Object.keys(node).some(key => key.startsWith('__reactProps$')))).toBe(true);
}

type Recorded = Window & { transitions?: { types: string[]; top: number }[] };

/** Records each view transition's types, and where the page was scrolled when it began. Call before the first load. */
export async function recordTransitions(page: Page) {
  await page.addInitScript(() => {
    const recorded: NonNullable<Recorded['transitions']> = [];
    (window as Recorded).transitions = recorded;
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (options) => {
      const types = typeof options === 'object' ? [...(options?.types ?? [])] : [];
      recorded.push({ types, top: window.scrollY });
      return start(options);
    };
  });
}

/** Waits for the one typed transition since the last call, and for it to finish. */
export async function expectTransition(page: Page, type: string, top?: number) {
  const typed = () => page.evaluate(() => (window as Recorded).transitions!.filter((run) => run.types.length > 0));
  await expect.poll(typed).toEqual([{ types: [type], top: top ?? expect.any(Number) }]);
  await expect.poll(() => page.evaluate(() => document.documentElement.matches(':active-view-transition'))).toBe(false);
  await page.evaluate(() => {
    (window as Recorded).transitions!.length = 0;
  });
}
