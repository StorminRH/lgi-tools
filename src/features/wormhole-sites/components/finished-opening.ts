/**
 * Whether a transition that just ended was a card's own content sliding open.
 * The waves inside slide too, and their ends bubble up to the card.
 */
export function finishedOpening(
  details: Pick<HTMLDetailsElement, 'open' | 'lastElementChild'> | null | undefined,
  ended: { readonly propertyName: string; readonly target: EventTarget | null },
): boolean {
  return !!details?.open && ended.propertyName === 'opacity' && ended.target === details.lastElementChild;
}
