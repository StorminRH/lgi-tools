import { describe, expect, it } from 'vitest';
import {
  SDE_SEED_DUMP_FORMAT,
  SDE_SEED_SOURCE_FILES,
  SDE_SEED_TABLES,
  buildSdeDumpDockerCommand,
  buildSdeRestoreDockerCommand,
  hashSdeSeedSources,
  parseSdeSeedArgs,
  parseSdeSeedPgTarget,
  prepareSdeSeedRun,
  sdeSeedAnalyzeSql,
  sdeSeedDumpFileName,
} from './sde-seed-cache';

const CONTENTS = Object.fromEntries(
  SDE_SEED_SOURCE_FILES.map((path, index) => [path, `body-${index}`]),
) as Record<string, string>;

describe('parseSdeSeedArgs', () => {
  it('reads --cache-dir and --force', () => {
    expect(parseSdeSeedArgs(['--cache-dir', '/mnt/sde-cache', '--force'])).toEqual({
      cacheDir: '/mnt/sde-cache',
      forceIngest: true,
    });
  });

  it('falls back to the env path when the flag is omitted', () => {
    expect(parseSdeSeedArgs([], '/mnt/from-env')).toEqual({
      cacheDir: '/mnt/from-env',
      forceIngest: false,
    });
  });

  it('prefers --cache-dir over the env path', () => {
    expect(parseSdeSeedArgs(['--cache-dir', '/mnt/flag'], '/mnt/from-env')).toEqual({
      cacheDir: '/mnt/flag',
      forceIngest: false,
    });
  });

  it('treats a blank env path as missing', () => {
    expect(parseSdeSeedArgs([], '   ')).toEqual({
      cacheDir: null,
      forceIngest: false,
    });
  });

  it('throws when --cache-dir has no path', () => {
    expect(() => parseSdeSeedArgs(['--cache-dir'])).toThrow('--cache-dir requires a path');
    expect(() => parseSdeSeedArgs(['--cache-dir', '--force'])).toThrow(
      '--cache-dir requires a path',
    );
  });

  it('throws on an unknown flag', () => {
    expect(() => parseSdeSeedArgs(['--nope'])).toThrow('Unknown argument: --nope');
  });
});

describe('hashSdeSeedSources', () => {
  it('is stable for the same contents and changes when a file changes', () => {
    const first = hashSdeSeedSources(CONTENTS);
    expect(first).toMatch(/^[0-9a-f]{12}$/);
    expect(hashSdeSeedSources(CONTENTS)).toBe(first);
    const changed = { ...CONTENTS, [SDE_SEED_SOURCE_FILES[0]]: 'other' };
    expect(hashSdeSeedSources(changed)).not.toBe(first);
  });

  it('throws when a listed source file is missing', () => {
    const rest = { ...CONTENTS };
    delete rest[SDE_SEED_SOURCE_FILES[0]];
    expect(() => hashSdeSeedSources(rest)).toThrow(
      `Missing SDE seed source file: ${SDE_SEED_SOURCE_FILES[0]}`,
    );
  });

  it('changes when the dump format or table list changes', () => {
    const first = hashSdeSeedSources(CONTENTS);
    expect(
      hashSdeSeedSources(CONTENTS, {
        tables: SDE_SEED_TABLES,
        format: `${SDE_SEED_DUMP_FORMAT}-next`,
      }),
    ).not.toBe(first);
    expect(
      hashSdeSeedSources(CONTENTS, {
        tables: [...SDE_SEED_TABLES, 'extra_table'],
        format: SDE_SEED_DUMP_FORMAT,
      }),
    ).not.toBe(first);
  });

  it('includes the coerce mapping in the hashed source list', () => {
    expect(SDE_SEED_SOURCE_FILES).toContain('src/data/eve-data/coerce.ts');
  });
});

describe('prepareSdeSeedRun', () => {
  const sourceHash = hashSdeSeedSources(CONTENTS);
  const fingerprint = 'c'.repeat(64);
  const cacheDir = '/mnt/sde-cache';
  const dumpPath = `${cacheDir}/sde-${fingerprint}-${sourceHash}.dump`;
  const input = {
    argv: ['--cache-dir', cacheDir],
    cacheDirEnv: undefined,
    sourceContents: CONTENTS,
    fingerprint,
    cachedFingerprint: () => fingerprint,
    dumpExists: (path: string) => path === dumpPath,
  };

  it('restores only the dump of the same required tables and import code', () => {
    expect(sdeSeedDumpFileName(fingerprint, sourceHash)).toBe(`sde-${fingerprint}-${sourceHash}.dump`);
    expect(prepareSdeSeedRun(input)).toEqual({ action: 'restore', cacheDir, sourceHash, fingerprint });
  });

  it.each([
    { name: 'new required tables under the same CCP build', patch: { fingerprint: 'a'.repeat(64) } },
    { name: 'new parser', patch: { sourceContents: { ...CONTENTS, 'src/data/eve-data/http-normalize.ts': 'v2' } } },
    { name: 'no cache dir', patch: { argv: [] } },
    { name: 'cache miss', patch: { dumpExists: () => false } },
    { name: 'forced ingest', patch: { argv: [...input.argv, '--force'] } },
  ])('ingests on $name', ({ patch }) => {
    expect(prepareSdeSeedRun({ ...input, ...patch }).action).toBe('ingest');
  });
});

describe('parseSdeSeedPgTarget', () => {
  it('reads user, password, database, and port', () => {
    expect(
      parseSdeSeedPgTarget('postgres://postgres:secret@localhost:5433/lgi'),
    ).toEqual({
      user: 'postgres',
      password: 'secret',
      database: 'lgi',
      port: '5433',
    });
  });

  it('defaults the port and decodes URI components', () => {
    expect(
      parseSdeSeedPgTarget('postgresql://user%40x:p%40ss@db.example/app'),
    ).toEqual({
      user: 'user@x',
      password: 'p@ss',
      database: 'app',
      port: '5432',
    });
  });

  it('throws when the username or database is missing', () => {
    expect(() => parseSdeSeedPgTarget('postgres://localhost/db')).toThrow(
      /username and database/,
    );
    expect(() => parseSdeSeedPgTarget('postgres://postgres@localhost/')).toThrow(
      /username and database/,
    );
  });
});

describe('docker pg commands', () => {
  const target = {
    user: 'postgres',
    password: 'pw',
    database: 'postgres',
    port: '5432',
  };

  it('forwards PGPASSWORD via env and mounts the cache disk', () => {
    const dump = buildSdeDumpDockerCommand('/mnt/sde-cache', 'sde-1-aa.dump', target);
    expect(dump.file).toBe('docker');
    expect(dump.env).toEqual({ PGPASSWORD: 'pw' });
    expect(dump.args).not.toContain('pw');
    expect(dump.args).toContain('--network');
    expect(dump.args).toContain('/mnt/sde-cache:/sde-cache');
    expect(dump.args).toContain('pg_dump');
    expect(dump.args).toContain('-Fc');
    expect(dump.args).toContain('--data-only');
    for (const table of SDE_SEED_TABLES) {
      expect(dump.args).toContain(`public.${table}`);
    }
    expect(dump.args.at(-1)).toBe('/sde-cache/sde-1-aa.dump');
  });

  it('restores with disabled triggers and parallel jobs', () => {
    const restore = buildSdeRestoreDockerCommand(
      '/mnt/sde-cache',
      'sde-1-aa.dump',
      target,
    );
    expect(restore.args).toContain('pg_restore');
    expect(restore.args).toContain('--disable-triggers');
    expect(restore.args).toContain('-j');
    expect(restore.args).toContain('4');
    expect(restore.args.at(-1)).toBe('/sde-cache/sde-1-aa.dump');
  });

  it('lists every seed table in ANALYZE', () => {
    const sql = sdeSeedAnalyzeSql();
    expect(sql.startsWith('ANALYZE ')).toBe(true);
    for (const table of SDE_SEED_TABLES) {
      expect(sql).toContain(table);
    }
  });
});
