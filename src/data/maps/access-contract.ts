export const MAP_ROLES = ['viewer', 'editor', 'admin'] as const;

export type MapRole = (typeof MAP_ROLES)[number];

/** The roles a creator may hand out with a new map; Admin is granted only once the map exists. */
export const MAP_CREATE_ROLES = ['viewer', 'editor'] as const satisfies readonly MapRole[];

export function isMapCreateRole(role: MapRole | null): role is (typeof MAP_CREATE_ROLES)[number] {
  return MAP_CREATE_ROLES.some((createRole) => createRole === role);
}

/**
 * Maps per claim-revocation request: Next slices a user's maps into batches of
 * this size and Convex rejects a larger one, keeping each revocation mutation
 * below Convex's per-mutation read and write limits.
 */
export const MAP_CLAIM_PURGE_BATCH = 32;

/**
 * A claim set is character-scoped when every claim names its characters. An
 * empty set names none, so it never confirms scoping. Next uses it to require
 * Convex's confirmation; Convex uses it to decide what it confirms.
 */
export function claimsCarryCharacters(
  claims: readonly { readonly characters?: readonly unknown[] | undefined }[],
): boolean {
  return claims.length > 0 && claims.every((claim) => claim.characters !== undefined);
}

export const MAP_ACCESS_OWNER_TYPES = ['character', 'corporation'] as const;
export type MapAccessOwnerType = (typeof MAP_ACCESS_OWNER_TYPES)[number];

export interface CorporationAccessOption {
  readonly corporationId: number;
  /** The canvas can draw the cached label until New Map requests a current one. */
  readonly namePending?: boolean;
  readonly name: string;
}

export interface MapAccessGrantOption {
  readonly ownerType: MapAccessOwnerType;
  readonly ownerId: number;
  readonly role: MapRole;
  readonly name: string;
}

export type MapCapability = 'view' | 'edit';

export interface MapRoleCapabilities {
  readonly canView: boolean;
  readonly canEdit: boolean;
}

export const MAP_ROLE_CAPABILITIES: Readonly<Record<MapRole, MapRoleCapabilities>> = {
  viewer: { canView: true, canEdit: false },
  editor: { canView: true, canEdit: true },
  admin: { canView: true, canEdit: true },
};

export const MAP_ROLE_PRECEDENCE: readonly MapRole[] = ['admin', 'editor', 'viewer'];

export function canonicalizeMapRoles(roles: readonly MapRole[]): MapRole[] {
  const unique = new Set(roles);
  const ranked = MAP_ROLE_PRECEDENCE.filter((role) => unique.has(role));
  const unranked = [...unique].filter((role) => !MAP_ROLE_PRECEDENCE.includes(role));
  return [...ranked, ...unranked];
}

const CAPABILITY_FLAGS = {
  view: 'canView',
  edit: 'canEdit',
} as const satisfies Record<MapCapability, keyof MapRoleCapabilities>;

export function roleAllows(role: MapRole, capability: MapCapability): boolean {
  const capabilities = MAP_ROLE_CAPABILITIES[role] as MapRoleCapabilities | undefined;
  if (capabilities === undefined) return false;
  return capabilities[CAPABILITY_FLAGS[capability]];
}

export function rolesAllow(
  roles: readonly MapRole[],
  capability: MapCapability,
): boolean {
  return roles.some((role) => roleAllows(role, capability));
}

export interface MapBlockOption {
  readonly characterId: number;
  readonly name: string;
}
