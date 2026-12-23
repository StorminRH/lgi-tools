/**
 * Refuse to dispatch when the effective error-budget remaining falls below
 * this floor. ESI's ceiling is 100 errors per window; refusing at 20 left
 * (80% spent) leaves slack for in-flight calls and for the egress-IP sharing
 * that makes our mirror an approximation.
 */
export const ESI_BUDGET_FLOOR = 20;

export type EsiBudgetExhaustedReason =
  | 'error_budget'
  | 'esi_420'
  | 'group_budget'
  | 'history_cap'
  | 'maintenance'
  | 'rate_limited'
  | 'scoreboard_unavailable'
  | 'trickle_capped';

export class EsiBudgetExhaustedError extends Error {
  constructor(
    public readonly remaining: number,
    public readonly reason: EsiBudgetExhaustedReason = 'error_budget',
    public readonly retryAfterSeconds: number | null = null,
    public readonly resource: string | null = null,
  ) {
    super(
      `ESI error budget exhausted (${reason}): ${remaining} remaining (floor ${ESI_BUDGET_FLOOR})`,
    );
    this.name = 'EsiBudgetExhaustedError';
  }
}

/** The gate refused a background call because ESI is in unscheduled maintenance. */
export function isMaintenanceRefusal(error: unknown): boolean {
  return error instanceof EsiBudgetExhaustedError && error.reason === 'maintenance';
}

/** A refusal over our own ESI allowance. The gate's maintenance pause is CCP's outage, not a spent budget. */
export function isBudgetRefusal(error: unknown): error is EsiBudgetExhaustedError {
  return error instanceof EsiBudgetExhaustedError && error.reason !== 'maintenance';
}

/**
 * A 5xx from ESI. The gate keeps what ESI sent with it, its body text,
 * every `x-esi-*` header and its Expires, so a 503 during downtime shows
 * CCP's real answer and the status row can expire when CCP says.
 */
export class EsiServerError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string | null = null,
    public readonly esiHeaders: Readonly<Record<string, string>> = {},
  ) {
    super(`ESI server error: ${status}`);
    this.name = 'EsiServerError';
  }
}

/** ESI refused the request itself, with a 4xx other than its limit answers. */
export class EsiClientError extends Error {
  constructor(public readonly status: number) {
    super(`ESI client error: ${status}`);
    this.name = 'EsiClientError';
  }
}

export class EsiContractError extends Error {
  constructor() {
    super('ESI response failed boundary validation');
    this.name = 'EsiContractError';
  }
}
