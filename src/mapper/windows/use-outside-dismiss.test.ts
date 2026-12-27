import { expect, test, vi } from 'vitest';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  ...rt.react,
}));

import { announceMenuOpen } from '@/components/ui/popup-open';
import { useOutsideDismiss } from './use-outside-dismiss';

/** An element that matches the given selectors, itself or through an ancestor. */
class PageElement {
  constructor(private readonly within: readonly string[] = []) {}
  closest(selector: string) {
    return this.within.includes(selector) ? this : null;
  }
}

function pointer(type: string, target: PageElement, x = 0) {
  const event = new Event(type);
  Object.defineProperties(event, {
    target: { value: target },
    clientX: { value: x },
    clientY: { value: 0 },
    pointerId: { value: 1 },
  });
  return event;
}

test('a click outside the card dismisses it; a drag, a popup, and an ignored element do not', () => {
  const page = Object.assign(new EventTarget(), { querySelector: vi.fn(() => null as object | null) });
  vi.stubGlobal('document', page);
  vi.stubGlobal('Element', PageElement);
  try {
    const inside = new PageElement();
    const outside = new PageElement();
    const cardRef = { current: { contains: (element: unknown) => element === inside } as unknown as HTMLElement };
    const onDismiss = vi.fn();
    const press = (target: PageElement, moved = 0) => {
      page.dispatchEvent(pointer('pointerdown', target));
      page.dispatchEvent(pointer('pointerup', target, moved));
    };
    const mount = (options?: Parameters<typeof useOutsideDismiss>[2]) =>
      rt.render(() => useOutsideDismiss(cardRef, onDismiss, options));

    mount({ ignore: '.system' });
    press(inside);
    press(outside, 40);
    press(new PageElement(['.system']));
    press(new PageElement(['[data-open]']));
    page.querySelector.mockReturnValue({});
    press(outside);
    page.querySelector.mockReturnValue(null);
    page.dispatchEvent(pointer('pointerdown', outside));
    page.dispatchEvent(new Event('pointercancel'));
    page.dispatchEvent(pointer('pointerup', outside));
    // A drag that comes back to where it started is still a drag.
    page.dispatchEvent(pointer('pointerdown', outside));
    page.dispatchEvent(pointer('pointermove', outside, 40));
    page.dispatchEvent(pointer('pointermove', outside));
    page.dispatchEvent(pointer('pointerup', outside));
    expect(onDismiss).not.toHaveBeenCalled();

    page.dispatchEvent(pointer('pointerdown', outside));
    page.dispatchEvent(pointer('pointermove', outside, 2));
    page.dispatchEvent(pointer('pointerup', outside, 2));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    // Pressing a menu's button opens the menu before the release, and still closes the card.
    page.dispatchEvent(pointer('pointerdown', outside));
    page.querySelector.mockReturnValue({});
    page.dispatchEvent(pointer('pointerup', outside));
    expect(onDismiss).toHaveBeenCalledTimes(2);
    page.querySelector.mockReturnValue(null);

    // A menu opening outside the card closes it with no pointer involved; one inside does not.
    announceMenuOpen(inside as unknown as Element);
    expect(onDismiss).toHaveBeenCalledTimes(2);
    announceMenuOpen(outside as unknown as Element);
    announceMenuOpen(undefined);
    expect(onDismiss).toHaveBeenCalledTimes(4);

    // A card that is already closing stops listening.
    mount({ enabled: false });
    press(outside);
    announceMenuOpen(outside as unknown as Element);
    expect(onDismiss).toHaveBeenCalledTimes(4);
  } finally {
    rt.unmount();
    vi.unstubAllGlobals();
  }
});
