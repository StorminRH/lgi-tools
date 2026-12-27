/** Shared by a pilot's rail portrait and its sheet portrait, so one morphs into the other. */
export function pilotTransitionName(characterId: number): string {
  return `pilot-${characterId}`;
}
