/** Whether the card is still sliding: its content is clipped until the card has its full height. */
function clipped(content: Pick<Element, 'scrollHeight' | 'clientHeight'> | null): boolean {
  return content !== null && content.scrollHeight - content.clientHeight > 1;
}

/**
 * Waits for a card to finish sliding open, and says whether it did with the
 * page still where it was. A card closed or removed part-way, or a reader who
 * scrolled meanwhile, makes that false. Where nothing slides, as with reduced
 * motion or in a browser without `::details-content`, the wait is one frame.
 *
 * It measures the content because browsers do not list the height transition,
 * which is on `::details-content`, among the card's animations.
 */
export async function openedInPlace(
  details: Pick<HTMLDetailsElement, 'open' | 'isConnected'> & {
    lastElementChild: Pick<Element, 'scrollHeight' | 'clientHeight'> | null;
  },
  scrollTop: () => number,
): Promise<boolean> {
  const from = scrollTop();
  const inPlace = () => details.open && details.isConnected && scrollTop() === from;
  // The first frame is for a first opening, which is still rendering its waves when the toggle is heard.
  do await new Promise(requestAnimationFrame);
  while (inPlace() && clipped(details.lastElementChild));
  return inPlace();
}
