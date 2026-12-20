import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { HelpPopover } from './help-popover';

type Props = Parameters<typeof HelpPopover>[0];

/** The closed popover renders only its trigger; returns that button's classes. */
function triggerClasses(props: Partial<Props> = {}): string[] {
  const html = renderToStaticMarkup(
    HelpPopover({ label: 'Fee breakdown', children: createElement('p', null, 'Body'), ...props }),
  );
  const trigger = /^<button type="button"[^>]*aria-haspopup="dialog"[^>]*aria-label="Fee breakdown"[^>]*>\?<\/button>$/.exec(html);
  expect(trigger, html).not.toBeNull();
  return /class="([^"]*)"/.exec(trigger![0])![1]!.split(' ');
}

test('HelpPopover draws a neutral (?) button named by its label, and turns the mark amber when something inside wants a look', () => {
  const neutral = triggerClasses();
  expect(neutral).toContain('text-muted');
  expect(neutral).not.toContain('text-dps-mid');

  const attention = triggerClasses({ attention: true });
  expect(attention).toContain('text-dps-mid');
  expect(attention).not.toContain('text-muted');
});
