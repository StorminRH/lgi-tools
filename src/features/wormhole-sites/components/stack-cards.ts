/**
 * A flex column per slot. Keep every card in the same keyed list so a sort
 * (including a live price change) can move it across columns without losing
 * the open waves, focus or ongoing refresh. No card heights are read.
 */
export function stackCards(grid: HTMLElement): () => void {
  // Older engines keep the server's ordinary grid.
  if (typeof HTMLSlotElement === 'undefined' || !HTMLSlotElement.prototype.assign) return () => {};
  const root = grid.shadowRoot ?? grid.attachShadow({ mode: 'open', slotAssignment: 'manual' });
  if (!root.firstChild) {
    for (let i = 0; i < 2; i++) {
      const slot = document.createElement('slot');
      slot.setAttribute('part', i === 0 ? 'column' : 'column second');
      root.append(slot);
    }
  }
  const [left, right] = root.querySelectorAll('slot');
  const columns = matchMedia('(width >= 52rem)');
  function layout() {
    const cards = Array.from(grid.children);
    left!.assign(...(columns.matches ? cards.filter((_, i) => i % 2 === 0) : cards));
    right!.assign(...(columns.matches ? cards.filter((_, i) => i % 2 === 1) : []));
  }
  layout();
  grid.dataset.stacked = '';
  columns.addEventListener('change', layout);
  return () => columns.removeEventListener('change', layout);
}
