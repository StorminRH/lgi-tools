export const FEATURE_ACTIONS = ['site_expanded', 'multibuy_copied', 'atlas_map_created'] as const;
export type FeatureAction = (typeof FEATURE_ACTIONS)[number];

export type ServerUsageAction =
  | 'auth_login'
  | 'auth_logout'
  | 'role_change'
  | 'character_switch'
  | 'character_unlink'
  | 'admin_character_unlink'
  | 'admin_force_logout'
  | 'admin_character_reassign'
  | 'feedback_submitted'
  | 'cross_origin_mutation'
  | 'price_source_degraded'
  | 'market_price_refresh'
  | 'market_price_write_behind'
  | 'market_history_refresh'
  | 'market_history_write_behind'
  | 'owned_data_read'
  | 'planner_open_timing'
  | 'neon_cold_start_retry'
  | 'cron_prices'
  | 'cron_industry_indices'
  | 'cron_sde'
  | 'cron_sde_cache'
  | 'cron_gsc'
  | 'cron_wh_statics'
  | 'cron_map_purge'
  | 'cron_housekeeping'
  | 'cron_net_worth'
  | 'eve_token_refresh_invalid_grant'
  | 'eve_token_refresh_timeout'
  | 'eve_token_refresh_connection'
  | 'eve_token_refresh_provider_5xx'
  | 'eve_token_refresh_unexpected'
  | 'eve_token_refresh_race'
  | 'account_purge'
  | 'auth_merge'
  | 'capability_outcome'
  | 'feature_failure';
export type UsageAction = 'page_view' | FeatureAction | ServerUsageAction;

export interface DateRange {
  from: Date;
  to: Date;
}

export interface RoleChangeAuditEntry {
  timestamp: Date;
  actorCharacterId: number | null;
  actorName: string | null;
  targetCharacterId: number | null;
  targetName: string | null;
  from: string | null;
  to: string | null;
}

export interface FallbackRateData {
  esi: number;
  fallback: number;
  perDay: { day: string; esi: number; fallback: number }[];
}

export interface CronOutcomeCount {
  outcome: string;
  count: number;
  avgDurationMs: number;
}

export interface CronLastRun {
  action: UsageAction;
  timestamp: Date;
  outcome: string | null;
}

export interface DegradationCallerCount {
  caller: string;
  count: number;
}

export interface RefreshVolumePoint {
  day: string;
  fetched: number;
  written: number;
}

export interface ReturningVsNew {
  newUsers: number;
  returning: number;
}

export interface SearchVsDirect {
  referred: number;
  direct: number;
}
