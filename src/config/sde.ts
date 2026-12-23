// Next requires literal route exports. Their type annotations keep this budget in sync.
export const SDE_MAX_DURATION_SECONDS = 300;

/** Planner pages are optional, so a hosted run stops building them this long
 * after it starts. Next only sends queued cache expiry once the handler
 * returns, and the rest of the budget lets it. */
export const SDE_PLANNER_CUTOFF_SECONDS = 240;
