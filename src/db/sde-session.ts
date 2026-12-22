import { sql } from 'drizzle-orm';
import { SDE_MAX_DURATION_SECONDS } from '@/config/sde';
import type { AnyPgDb } from '@/lib/db-types';
import type { ReservedConnection } from './index';
import { ADVISORY_LOCKS } from './lock-keys';

const settings = {
  statement_timeout: `${SDE_MAX_DURATION_SECONDS + 15}s`,
  idle_in_transaction_session_timeout: '60s',
  tcp_keepalives_idle: '30',
  tcp_keepalives_interval: '10',
  tcp_keepalives_count: '3',
};

export function configureSdePublication(tx: AnyPgDb) {
  return tx.execute(sql`
    SELECT set_config(key, value, true) FROM jsonb_each_text(${JSON.stringify(settings)}::text::jsonb)
  `);
}

// This session stays idle outside the publication transaction. Bound its
// lifetime if the worker freezes, but keep a healthy long CLI import alive.
export async function withSdeLockSettings<T>(session: ReservedConnection, run: () => Promise<T>) {
  const config = JSON.stringify({ ...settings, idle_session_timeout: `${SDE_MAX_DURATION_SECONDS + 30}s` });
  const [prior] = await session<{ defaults: string }[]>`
    SELECT jsonb_object_agg(key, current_setting(key))::text AS defaults
    FROM jsonb_object_keys(${config}::text::jsonb) AS key
  `;
  if (!prior) throw new Error('Missing SDE session settings');
  const apply = (values: string) => session`
    SELECT set_config(key, value, false) FROM jsonb_each_text(${values}::text::jsonb)
  `;
  await apply(config);
  const heartbeat = setInterval(() => {
    void session`SELECT 1`.catch(() => clearInterval(heartbeat));
  }, 120_000);
  try {
    return await run();
  } finally {
    clearInterval(heartbeat);
    await apply(prior.defaults);
  }
}

export type SdeLockHolder = {
  pid: number;
  backend_start: string | null;
  state: string | null;
  state_change: string | null;
};

// Static SQL shared by postgres-js and the HTTP admin read. No query text,
// connection details or parameters. The lock may already have been released.
const holderQuery = `
  SELECT a.pid, a.backend_start, a.state, a.state_change
  FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
  WHERE l.locktype = 'advisory' AND l.granted AND l.objsubid = 1
    AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
    AND (l.classid::bigint << 32 | l.objid::bigint) = ${ADVISORY_LOCKS.sdeIngest}
  LIMIT 1
`;

export const sdeLockHolder = sql<SdeLockHolder | null>`(SELECT row_to_json(h) FROM (${sql.raw(holderQuery)}) h)`;

export async function sdeContention(session: ReservedConnection) {
  const [row] = await session.unsafe<{ holder: SdeLockHolder }[]>(
    `SELECT row_to_json(h) AS holder FROM (${holderQuery}) h`,
  ).catch(() => []);
  const holder = row?.holder ?? null;
  console.info(JSON.stringify({ scope: 'sde:busy', holder }));
  return { busy: true, holder } as const;
}
