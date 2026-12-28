/** The row height and gap in SitesFilterLayout.css. Firefox stops at 10,000 rows, so 1px ones would run out. */
const ROW = 2;
const GAP = 14;

/** Only the two-column layout in SitesFilterLayout.css needs measured row spans. */
export function stackCards(grid: HTMLElement): () => void {
  const columns = matchMedia('(width >= 52rem)');
  // ResizeObserver delivers initial sizes before paint and follows card animations.
  // Using its measurements avoids forcing layout between writes to different cards.
  const observer = new ResizeObserver(entries => {
    for (const entry of entries) {
      const height = Math.round(entry.borderBoxSize[0]!.blockSize);
      if (!height) continue; // A hidden list keeps the sizes it had.
      const card = entry.target as HTMLElement;
      const rows = String(Math.ceil((height + GAP) / ROW));
      if (card.style.getPropertyValue('--card-rows') !== rows) card.style.setProperty('--card-rows', rows);
    }
    grid.dataset.stacked = '';
  });

  function layout() {
    if (columns.matches) {
      for (const card of grid.children) observer.observe(card, { box: 'border-box' });
    } else {
      observer.disconnect();
      delete grid.dataset.stacked;
    }
  }

  layout();
  columns.addEventListener('change', layout);
  return () => {
    columns.removeEventListener('change', layout);
    observer.disconnect();
  };
}
