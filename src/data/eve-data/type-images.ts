import { isScienceActivity } from './constants';

export type TypeIconVariant = 'icon' | 'render' | 'bp' | 'bpc';

export type EveImageDescriptor = { typeId: number; variant: TypeIconVariant };

const RENDERABLE_CATEGORIES = new Set(['Ship', 'Drone', 'Structure']);

export function itemImage(typeId: number): EveImageDescriptor {
  return { typeId, variant: 'icon' };
}

export function blueprintImage(blueprintTypeId: number): EveImageDescriptor {
  return { typeId: blueprintTypeId, variant: 'bp' };
}

export function nodeImage(
  producingBlueprintTypeId: number | undefined,
  typeId: number,
): EveImageDescriptor {
  return producingBlueprintTypeId !== undefined
    ? blueprintImage(producingBlueprintTypeId)
    : itemImage(typeId);
}

export function jobImage(
  activityId: number,
  productTypeId: number | undefined,
  blueprintTypeId: number,
): EveImageDescriptor {
  if (isScienceActivity(activityId)) {
    return blueprintImage(productTypeId ?? blueprintTypeId);
  }
  return productTypeId !== undefined
    ? itemImage(productTypeId)
    : blueprintImage(blueprintTypeId);
}

export function isRenderableCategory(categoryName: string): boolean {
  return RENDERABLE_CATEGORIES.has(categoryName);
}
