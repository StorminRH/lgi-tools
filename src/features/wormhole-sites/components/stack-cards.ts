function setOffset(element: HTMLElement, name: string, value: string) {
  if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
}

function offset(height: number, gaps: number) {
  return `calc(${height}px + ${gaps} * var(--card-gap))`;
}

// Every card stays in one sorted list for Tab, reading order and React state.
// Offset the two columns independently without a grid track for every 2px.
function placeCards(grid: HTMLElement, heights: Map<Element, number>) {
  const cards = Array.from(grid.children) as HTMLElement[];
  if (cards.some(card => !heights.has(card))) {
    delete grid.dataset.stacked;
    return;
  }
  const columns = [0, 0];
  cards.forEach((card, i) => {
    const column = i % 2;
    const height = columns[column]!;
    setOffset(card, '--card-top', offset(height, Math.floor(i / 2)));
    columns[column] = height + heights.get(card)!;
  });
  const sizes = columns.map((height, i) =>
    offset(height, Math.max(0, Math.ceil((cards.length - i) / 2) - 1)));
  setOffset(grid, '--stack-height', `max(${sizes.join(', ')})`);
  grid.dataset.stacked = '';
}

/** One observer per catalogue. Sorts reuse measurements and filters only change membership. */
export function stackCards(root: HTMLElement) {
  const heights = new Map<Element, number>();
  let observed = new Set<Element>();
  const observer = new ResizeObserver(entries => {
    const changed = new Set<HTMLElement>();
    for (const entry of entries) {
      const height = entry.borderBoxSize[0]?.blockSize;
      const grid = entry.target.parentElement;
      if (!height || !grid || !observed.has(entry.target) || heights.get(entry.target) === height) continue;
      heights.set(entry.target, height);
      changed.add(grid);
    }
    for (const grid of changed) placeCards(grid, heights);
  });
  const columns = matchMedia('(width >= 52rem)');
  function sync() {
    const next = new Set<Element>();
    for (const grid of root.querySelectorAll<HTMLElement>('[data-card-grid]')) {
      if (!columns.matches) {
        grid.dataset.stacked = '';
        continue;
      }
      for (const card of grid.children) {
        next.add(card);
        if (!observed.has(card)) observer.observe(card, { box: 'border-box' });
      }
      placeCards(grid, heights);
    }
    for (const card of observed) {
      if (next.has(card)) continue;
      observer.unobserve(card);
      heights.delete(card);
    }
    observed = next;
  }
  columns.addEventListener('change', sync);
  return {
    sync,
    dispose() {
      columns.removeEventListener('change', sync);
      observer.disconnect();
    },
  };
}
