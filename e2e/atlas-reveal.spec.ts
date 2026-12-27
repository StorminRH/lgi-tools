import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/** Atlas itself needs an admin and a live map, so its stylesheet runs here on a bare card and leader. */
async function mountCard(page: Page, busy: boolean) {
  await page.goto('about:blank');
  await page.setContent(`
    <style>:root { --ease-out-expo: ease-out; }</style>
    <style>${readFileSync('src/mapper/motion/motion-contract.css', 'utf8')}</style>
    <div data-signature-editor-layer></div>
    <template>
      <svg data-signature-editor-leader>
        <path class="map-leader-bracket" d="M 0 0 V 10" />
        <path class="map-leader-path" pathLength="1" d="M 0 5 H 50" />
      </svg>
      <section class="map-reveal"><div><section aria-busy="${busy}">Site</section></div></section>
    </template>`);
}

/** Added once the page is up, as Atlas adds a card, so it plays its opening. */
const addCard = (page: Page) => page.evaluate(() => {
  const card = document.querySelector('template')!.content.cloneNode(true);
  document.querySelector('[data-signature-editor-layer]')!.append(card);
});

const shut = (page: Page) => page.locator('.map-reveal').evaluate(
  card => Number(getComputedStyle(card).getPropertyValue('--map-reveal-side')));

/**
 * Adds a card and dismisses it at once, letting its site settle with the
 * dismissal or a frame later, and reports whether any of it ever showed. All
 * in one call, so a slow runner cannot give the card time to open.
 */
const showedWhileClosing = (page: Page, settles: 'with it' | 'a frame later') => page.evaluate(async (settles) => {
  document.querySelector('[data-signature-editor-layer]')!
    .append(document.querySelector('template')!.content.cloneNode(true));
  const card = document.querySelector('.map-reveal')!;
  const line = document.querySelector('.map-leader-path')!;
  const frame = () => new Promise(requestAnimationFrame);
  const showing = () => {
    const [box, path] = [getComputedStyle(card), getComputedStyle(line)];
    const drawn = path.strokeDasharray === 'none' || parseFloat(path.strokeDashoffset) < 1;
    return (Number(box.opacity) > 0 && Number(box.getPropertyValue('--map-reveal-side')) < 1)
      || (path.visibility === 'visible' && Number(path.opacity) > 0 && drawn);
  };
  // Reading the styles starts the opening.
  let showed = showing();
  card.setAttribute('data-closing', '');
  line.parentElement!.setAttribute('data-closing', '');
  if (settles === 'a frame later') await frame();
  card.querySelector('[aria-busy]')!.setAttribute('aria-busy', 'false');
  for (const end = performance.now() + 260; performance.now() < end; await frame()) showed ||= showing();
  return showed;
}, settles);

test('an Atlas card opens, and shuts again when it is dismissed', async ({ page }) => {
  await mountCard(page, false);
  await addCard(page);
  await expect.poll(() => shut(page)).toBeLessThan(0);
  await page.locator('.map-reveal').evaluate(card => card.setAttribute('data-closing', ''));
  await expect.poll(() => shut(page)).toBe(1);
});

test('an Atlas card dismissed before it opens never shows', async ({ page }) => {
  await mountCard(page, false);
  expect(await showedWhileClosing(page, 'with it')).toBe(false);
});

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  for (const settles of ['with it', 'a frame later'] as const) {
    test(`an Atlas card dismissed while its site loads stays hidden when the request settles ${settles} (${reducedMotion})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await mountCard(page, true);
      expect(await showedWhileClosing(page, settles)).toBe(false);
    });
  }
}
