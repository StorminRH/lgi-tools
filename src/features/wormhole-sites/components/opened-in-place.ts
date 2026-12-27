/** Far longer than a slide takes, so only a card that can never show its full height gets here. */
const GIVE_UP_MS = 1000;

const heightOf = (element: Pick<Element, 'getBoundingClientRect'> | null) => element?.getBoundingClientRect().height ?? 0;

const nextFrame = () => new Promise<number>(requestAnimationFrame);

/**
 * Waits for a card to finish sliding open, and says whether it did with the
 * page still where it was. A card closed or removed part-way, or a reader who
 * scrolled meanwhile, makes that false. Where nothing slides, as with reduced
 * motion or in a browser without `::details-content`, the wait is one frame.
 *
 * The slide is over once the card's content is as tall as what is in it.
 * Browsers do not list the slide itself, which is on `::details-content`,
 * among the card's animations, and what overflows the content says nothing: a
 * price flash spills past it long after the slide.
 */
export async function openedInPlace(
  details: Pick<HTMLDetailsElement, 'open' | 'isConnected'> & {
    lastElementChild: Pick<Element, 'getBoundingClientRect'> & {
      firstElementChild: Pick<Element, 'getBoundingClientRect'> | null;
    } | null;
  },
  scrollTop: () => number,
): Promise<boolean> {
  const from = scrollTop();
  const inPlace = () => details.open && details.isConnected && scrollTop() === from;
  const sliding = () => {
    const content = details.lastElementChild;
    return heightOf(content) + 1 < heightOf(content?.firstElementChild ?? null);
  };
  // The first frame is for a first opening, which is still rendering its waves when the toggle is heard.
  const start = await nextFrame();
  for (let now = start; inPlace() && sliding() && now - start < GIVE_UP_MS;) now = await nextFrame();
  return inPlace() && !sliding();
}
