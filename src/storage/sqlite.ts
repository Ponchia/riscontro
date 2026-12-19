import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { SqlDriver, Statement } from './driver.js';
export class SqliteDriver implements SqlDriver {
  readonly database: DatabaseSync;
  // Connection-local compiled SQL only. Never cache rows across requests.
  private readonly preparedReads = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  private read(s: Statement) {
    let prepared = this.preparedReads.get(s.sql);
    if (!prepared) {
      prepared = this.database.prepare(s.sql);
      if (this.preparedReads.size >= 32)
        this.preparedReads.delete(this.preparedReads.keys().next().value!);
      this.preparedReads.set(s.sql, prepared);
    }
    return prepared.all(...(s.params ?? []));
  }
  constructor(path: string, options: { readOnly?: boolean } = {}) {
    if (!options.readOnly && path !== ':memory:') {
      const parent = dirname(resolve(path));
      mkdirSync(parent, { recursive: true, mode: 0o700 });
    }
    this.database = new DatabaseSync(path, { timeout: 5000, readOnly: options.readOnly ?? false });
    this.database.exec(
      options.readOnly
        ? 'PRAGMA query_only=ON; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;'
        : 'PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;',
    );
    if (!options.readOnly && path !== ':memory:') chmodSync(path, 0o600);
  }
  async all<T extends Record<string, unknown>>(s: Statement): Promise<T[]> {
    return this.read(s) as T[];
  }
  async batch(statements: Statement[]): Promise<void> {
    this.write(statements);
  }
  async guardedBatch(guard: Statement, statements: Statement[]): Promise<boolean> {
    return this.write(statements, guard);
  }
  private write(statements: Statement[], guard?: Statement): boolean {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      if (guard && !this.database.prepare(guard.sql).get(...(guard.params ?? []))) {
        this.database.exec('ROLLBACK');
        return false;
      }
      for (const s of statements) this.database.prepare(s.sql).run(...(s.params ?? []));
      this.database.exec('COMMIT');
      return true;
    } catch (error) {
      if (this.database.isTransaction) this.database.exec('ROLLBACK');
      throw error;
    }
  }
  async readBatch(statements: Statement[]): Promise<Record<string, unknown>[][]> {
    this.database.exec('BEGIN');
    try {
      const rows = statements.map((s) => this.read(s));
      this.database.exec('COMMIT');
      return rows;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }
  close(): void {
    this.preparedReads.clear();
    this.database.close();
  }
}
