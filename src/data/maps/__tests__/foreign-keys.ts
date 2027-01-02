import type { DbForeignKey } from '@/db/__tests__/support/db-test-harness';

export const MAP_FOREIGN_KEYS: readonly DbForeignKey[] = [
  { table: 'maps', column: 'user_id', refTable: 'user', refColumn: 'id', onDelete: 'cascade' },
  { table: 'map_access', column: 'map_id', refTable: 'maps', refColumn: 'id', onDelete: 'cascade' },
  { table: 'map_blocks', column: 'map_id', refTable: 'maps', refColumn: 'id', onDelete: 'cascade' },
  { table: 'map_block_accounts', column: 'block_id', refTable: 'map_blocks', refColumn: 'id', onDelete: 'cascade' },
];

export const MAP_WITH_CHANGES_FOREIGN_KEYS: readonly DbForeignKey[] = [
  ...MAP_FOREIGN_KEYS,
  { table: 'map_access_changes', column: 'map_id', refTable: 'maps', refColumn: 'id', onDelete: 'cascade' },
];
