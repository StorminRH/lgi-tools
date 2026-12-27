/**
 * Waits for a card's own content to finish sliding open, and says whether it
 * did with the page still where it was. A card closed or removed part-way, or a
 * reader who scrolled meanwhile, makes that false. Where nothing slides, as
 * with reduced motion or in a browser without `::details-content`, the wait is
 * one frame.
 */
export async function openedInPlace(
  details: Pick<HTMLDetailsElement, 'open' | 'isConnected' | 'lastElementChild'>,
  scrollTop: () => number,
): Promise<boolean> {
  const from = scrollTop();
  // A first opening is still rendering its waves when the toggle is heard.
  await new Promise(requestAnimationFrame);
  const slides = details.lastElementChild?.getAnimations() ?? [];
  const slid = await Promise.all(slides.map(slide => slide.finished)).then(() => true, () => false);
  return slid && details.open && details.isConnected && scrollTop() === from;
}
