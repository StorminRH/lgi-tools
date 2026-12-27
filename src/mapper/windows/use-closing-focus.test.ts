import { afterEach, expect, test, vi } from 'vitest';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  ...rt.react,
}));

import { useClosingFocus } from './use-closing-focus';

const page = { activeElement: null as object | null };
const control = () => ({ blur: vi.fn(), focus: vi.fn() });

afterEach(() => {
  rt.unmount();
  vi.unstubAllGlobals();
});

test('focus leaves a card as it starts closing, back to its opener, and is not taken from anywhere else', () => {
  vi.stubGlobal('document', page);
  const [remove, opener, elsewhere] = [control(), control(), control()];
  const card = { current: { contains: (element: unknown) => element === remove } as unknown as HTMLElement };
  const render = (closing: boolean, returnTo?: () => HTMLElement | null) =>
    rt.render(useClosingFocus, card, closing, returnTo);
  const toOpener = () => opener as unknown as HTMLElement;

  page.activeElement = remove;
  render(false, toOpener);
  expect(remove.blur).not.toHaveBeenCalled();
  render(true, toOpener);
  expect(remove.blur).toHaveBeenCalledOnce();
  expect(opener.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });

  // Nothing opened it, or the opener is gone: focus still leaves the card.
  render(false);
  render(true);
  expect(remove.blur).toHaveBeenCalledTimes(2);

  page.activeElement = elsewhere;
  render(false, toOpener);
  render(true, toOpener);
  expect(elsewhere.blur).not.toHaveBeenCalled();
  expect(opener.focus).toHaveBeenCalledOnce();
});
