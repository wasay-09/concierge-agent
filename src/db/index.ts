import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SCHEMA } from './schema.js';

export type DB = Database.Database;

/**
 * Open (and migrate) a SQLite database.
 * `:memory:` is supported and used by the test-suite for isolation.
 */
export function openDatabase(path: string): DB {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}

let singleton: DB | undefined;

export function getDatabase(path: string): DB {
  if (!singleton) singleton = openDatabase(path);
  return singleton;
}

export function closeDatabase(): void {
  singleton?.close();
  singleton = undefined;
}
