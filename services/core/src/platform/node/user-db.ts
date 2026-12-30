import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate } from '../../user/migrations.js';
import type { SqlDb } from '../../user/sql.js';
import { runtimeEnv } from '../index.js';
import { projectRoot } from './paths.js';

export const USER_DB_FILE = 'laststream.db';

export { projectRoot };

export function userDbPath(): string {
  const raw = runtimeEnv().get('LASTADDON_DATA_DIR')?.trim();
  return join(resolve(projectRoot(), raw ? raw : 'data'), USER_DB_FILE);
}

function restrictFile(path: string): void {
  try {
    chmodSync(path, 0o600);
  } catch {
  }
}

export function wrapSqlite(db: DatabaseSync): SqlDb {
  return {
    prepare: (sql) => {
      const statement = db.prepare(sql);
      return {
        get: (...params) => statement.get(...params),
        all: (...params) => statement.all(...params),
        run: (...params) => statement.run(...params),
      };
    },
    exec: (sql) => db.exec(sql),
    transaction: (work) => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = work();
        db.exec('COMMIT');
        return result;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    close: () => db.close(),
  };
}

export function openUserDb(path: string): SqlDb {
  const inMemory = path === ':memory:';
  if (!inMemory) mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const raw = new DatabaseSync(path);
  if (!inMemory) restrictFile(path);
  raw.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (!inMemory) raw.exec('PRAGMA journal_mode = WAL;');
  const db = wrapSqlite(raw);
  migrate(db);
  return db;
}
