import {
  bigint,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type { DepthBand, PriceSource, RegionalDiscount } from './types';

export const marketPrices = pgTable(
  'market_prices',
  {
    typeId: integer('type_id').primaryKey(),
    bestBuy: doublePrecision('best_buy'),
    bestSell: doublePrecision('best_sell'),
    pct5Buy: doublePrecision('pct5_buy'),
    pct5Sell: doublePrecision('pct5_sell'),
    buyVolume: bigint('buy_volume', { mode: 'bigint' }),
    sellVolume: bigint('sell_volume', { mode: 'bigint' }),
    buyDepth: jsonb('buy_depth').$type<DepthBand[]>(),
    sellDepth: jsonb('sell_depth').$type<DepthBand[]>(),
    regionalDiscount: jsonb('regional_discount').$type<RegionalDiscount>(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    /** CCP's expiry as the row was written; the response store, not this column, decides freshness. Nullable so the column can go. */
    staleAfter: timestamp('stale_after', { withTimezone: true }),
    source: text('source').$type<PriceSource>().notNull().default('fuzzwork'),
  },
  (t) => ({
    staleAfterIdx: index('market_prices_stale_after_idx').on(t.staleAfter),
    updatedAtIdx: index('market_prices_updated_at_idx').on(t.updatedAt),
  }),
);
