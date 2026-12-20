import { randomBytes, createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { budgetDatabase } from '../collection-budget.js';
import { checkPath } from '../installation.js';
import { invariant } from '../errors.js';

export type Mail = (to: string, subject: string, text: string) => Promise<void>;
export type Grant = { host: string; accountId: string; siteTag: string; token: string };
export type GoogleAccess = {
  host: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};
export type Invitation = {
  cloudflare?: Grant;
  search?: GoogleAccess;
};
export type Invitations = Map<string, Invitation | undefined>;
// Keep inactive manual accounts behind every real timestamp in the pending index.
export const idleDue = Number.MAX_SAFE_INTEGER;
export interface Owner {
  email: string;
  id: string;
  kind: 'website' | 'project' | null;
  host: string | null;
  source: 'manual' | 'cloudflare' | 'public' | null;
  goal: string | null;
  weekly: number;
  alerts: number;
  paused: number;
  state: string;
  checked: number | null;
  due: number;
}
export function mailbox(s: string) {
  return (
    s.length <= 254 &&
    /^[a-z0-9][a-z0-9.+_-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(s)
  );
}
const secret = () => randomBytes(24).toString('base64url');
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const minute = 60000;

export async function accounts(root: string) {
  const folder = await checkPath(root, true);
  invariant(!(folder.mode & 0o077), 'Use a dedicated owner-only directory.');
  const db = (await budgetDatabase(join(root, '.accounts.db'), true))!;
  try {
    db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2000;' +
        'CREATE TABLE IF NOT EXISTS codes(email TEXT PRIMARY KEY,digest TEXT,issued INTEGER,attempts INTEGER,day INTEGER,sends INTEGER) STRICT;' +
        "CREATE TABLE IF NOT EXISTS owners(email TEXT PRIMARY KEY,id TEXT UNIQUE NOT NULL,session TEXT UNIQUE,expires INTEGER,kind TEXT,host TEXT,source TEXT,goal TEXT,weekly INTEGER DEFAULT 0,alerts INTEGER DEFAULT 0,paused INTEGER DEFAULT 0,state TEXT DEFAULT 'queued',checked INTEGER,due INTEGER DEFAULT 0) STRICT;" +
        'CREATE INDEX IF NOT EXISTS pending ON owners(paused,due);' +
        'CREATE TABLE IF NOT EXISTS search_sync(owner TEXT PRIMARY KEY REFERENCES owners(id), enabled INTEGER NOT NULL,due INTEGER NOT NULL DEFAULT 0,checked INTEGER,lastWeek TEXT,conflicts INTEGER DEFAULT 0,issue TEXT) STRICT;' +
        'CREATE TABLE IF NOT EXISTS notices(owner TEXT,kind TEXT,fingerprint TEXT,sent INTEGER,PRIMARY KEY(owner,kind)) STRICT;',
    );
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
export class Accounts {
  constructor(
    readonly db: DatabaseSync,
    readonly invites: Invitations,
    readonly send: Mail,
  ) {}
  async request(email: string, now: number) {
    if (!this.invites.has(email)) return;
    const code = secret();
    // Only invited addresses get a row. Do not refresh an existing code on rapid retries.
    const row = this.db
      .prepare(
        'INSERT INTO codes VALUES(?,?,?,0,?,1) ON CONFLICT(email) DO UPDATE SET digest=excluded.digest,issued=excluded.issued,attempts=0,day=excluded.day,sends=CASE WHEN codes.day=excluded.day THEN codes.sends+1 ELSE 1 END WHERE codes.issued<=? AND (codes.day<excluded.day OR codes.sends<12)',
      )
      .run(email, hash(code), now, Math.floor(now / 86400000), now - minute);
    if (!row.changes) return;
    try {
      await this.send(
        email,
        'Your Riscontro sign-in code',
        'Paste this code into the sign-in page within ten minutes.\n\n' +
          code +
          '\n\nIf you did not request it, ignore this message.',
      );
    } catch {
      this.db
        .prepare('UPDATE codes SET digest=NULL WHERE email=? AND digest=?')
        .run(email, hash(code));
      throw Error('Mail unavailable');
    }
  }
  verify(email: string, code: string, now: number) {
    if (!this.invites.has(email)) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare(
          'UPDATE codes SET attempts=attempts+1 WHERE email=? AND attempts<5 AND issued>? AND issued<=? RETURNING digest',
        )
        .get(email, now - 10 * minute, now);
      if (!row || row.digest !== hash(code)) {
        this.db.exec('COMMIT');
        return;
      }
      this.db.prepare('UPDATE codes SET digest=NULL WHERE email=?').run(email);
      const session = secret();
      this.db
        .prepare(
          'INSERT INTO owners(email,id,session,expires) VALUES(?,?,?,?) ON CONFLICT(email) DO UPDATE SET session=excluded.session,expires=excluded.expires',
        )
        .run(email, randomUUID(), hash(session), now + 86400000);
      this.db.exec('COMMIT');
      return session;
    } finally {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
    }
  }
  owner(session: string, now: number) {
    if (!/^[a-zA-Z0-9_-]{32}$/.test(session)) return;
    const row = this.db
      .prepare('SELECT * FROM owners WHERE session=? AND expires>?')
      .get(hash(session), now) as unknown as Owner | undefined;
    if (row && this.invites.has(row.email)) return row;
    return;
  }
  logout(session: string) {
    this.db
      .prepare('UPDATE owners SET session=NULL,expires=NULL WHERE session=?')
      .run(hash(session));
  }
}
