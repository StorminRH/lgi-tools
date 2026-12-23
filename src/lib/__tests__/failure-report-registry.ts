interface ConsoleException {
  /** How many console.error and console.warn calls the file makes. */
  readonly calls: number;
  readonly justification: string;
}

/**
 * The only production files that may write to the error log themselves. Every
 * other failure goes through `reportFailure`, which also stores it for the
 * admin dashboard. A new entry needs a reason why its message is not a
 * failure to store.
 */
export const CONSOLE_EXCEPTIONS: Readonly<Record<string, ConsoleException>> = {
  'src/lib/failure-report.ts': {
    calls: 1,
    justification: 'The shared report itself: the one line every reported failure is logged by.',
  },
  'src/data/telemetry/feature-failures.ts': {
    calls: 1,
    justification: 'The write that stores failures failed. Reporting that would try the same write again.',
  },
  'src/lib/neon-cold-start-retry.ts': {
    calls: 1,
    justification: 'Notes a database retry that is about to happen. If the retry fails too, the caller reports it.',
  },
  'src/platform/esi/dispatch.ts': {
    calls: 1,
    justification: "Keeps CCP's own headers and body from a 5xx in the log. The thrown error is reported by whoever handles it.",
  },
  'src/platform/esi/scoreboard/index.ts': {
    calls: 1,
    justification: 'Development only: says the call budget is not shared between processes on this machine.',
  },
  'src/lib/rate-limit.ts': {
    calls: 1,
    justification: 'Development only: says rate limits are off because no store is configured on this machine.',
  },
  'src/app/api/market-history/refresh/route.ts': {
    calls: 1,
    justification: 'Notes that a refresh stopped at its call budget, which is the design. The count is stored as a metric.',
  },
  'src/composition/account-lifecycle/owner-transfer.ts': {
    calls: 2,
    justification: 'Records two expected sign-in outcomes: a merge with nothing left to do, and a link that moves nothing.',
  },
  'src/data/convex/client.ts': {
    calls: 2,
    justification: "Passes the Convex browser client's own connection messages through to the console.",
  },
  'convex/mapStatics.ts': {
    calls: 1,
    justification: 'Notes a system whose static holes were left alone, with the reason. Nothing failed.',
  },
};
