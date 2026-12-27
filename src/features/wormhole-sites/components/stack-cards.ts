/** The row height and gap in SitesFilterLayout.css. Firefox stops at 10,000 rows, so 1px ones would run out. */
const ROW = 2;
const GAP = 14;

/**
 * Sizes every card in rows, which lets SitesFilterLayout.css stack each
 * column on its own, and keeps the sizes current while cards open and close.
 */
export function stackCards(grid: HTMLElement): () => void {
  const cards = [...grid.children] as HTMLElement[];
  const measure = (card: HTMLElement) => {
    // A hidden list measures nothing, and keeps the sizes it had.
    if (card.offsetHeight) card.style.setProperty('--card-rows', String(Math.ceil((card.offsetHeight + GAP) / ROW)));
  };
  cards.forEach(measure);
  grid.dataset.stacked = '';
  const observer = new ResizeObserver(entries => entries.forEach(entry => measure(entry.target as HTMLElement)));
  cards.forEach(card => observer.observe(card));
  return () => observer.disconnect();
}
