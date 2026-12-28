/** The row height and gap in SitesFilterLayout.css. Firefox stops at 10,000 rows, so 1px ones would run out. */
const ROW = 2;
const GAP = 14;

function sizeCard(card: HTMLElement, height: number) {
  // A hidden list keeps the sizes it had.
  if (!height) return;
  const rows = String(Math.ceil((height + GAP) / ROW));
  if (card.style.getPropertyValue('--card-rows') !== rows) card.style.setProperty('--card-rows', rows);
}

/** Only the two-column layout in SitesFilterLayout.css needs measured row spans. */
export function stackCards(grid: HTMLElement): () => void {
  const columns = matchMedia('(width >= 52rem)');
  const observer = new ResizeObserver(entries => {
    for (const entry of entries) {
      sizeCard(entry.target as HTMLElement, Math.round(entry.borderBoxSize[0]!.blockSize));
    }
  });

  function layout() {
    if (!columns.matches) {
      observer.disconnect();
      delete grid.dataset.stacked;
      return;
    }
    // Finish all layout reads before changing any row spans. Subsequent
    // measurements come directly from the observer, including during animation.
    const sizes = Array.from(grid.children, child => {
      const card = child as HTMLElement;
      return { card, height: card.offsetHeight };
    });
    for (const { card, height } of sizes) {
      sizeCard(card, height);
      observer.observe(card, { box: 'border-box' });
    }
    grid.dataset.stacked = '';
  }

  layout();
  columns.addEventListener('change', layout);
  return () => {
    columns.removeEventListener('change', layout);
    observer.disconnect();
  };
}
