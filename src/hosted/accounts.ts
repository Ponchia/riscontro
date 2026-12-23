import { randomBytes, createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { budgetDatabase } from '../collection-budget.js';
import { checkPath } from '../installation.js';
import { invariant } from '../errors.js';
import type { Services, Tools } from './settings.js';
import { contentSchema } from '../content/library.js';

export type Mail = (to: string, subject: string, text: string) => Promise<void>;
export type Grant = { host: string; accountId: string; siteTag: string; token: string };
export type GoogleAccess = {
  host: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};
export type Invitation = {
  tools?: Tools;
  cloudflare?: Grant;
  search?: GoogleAccess;
};
export type Invitations = Map<string, Invitation | undefined>;
// Keep inactive manual accounts behind every real timestamp in the pending index.
export const idleDue = Number.MAX_SAFE_INTEGER;
export interface Owner {
  email: string;
  id: string;
  kind: 'website' | 'project' | 'creator' | null;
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
/** Workspaces with a weekly check-in and a business result. */
export const hasWeeks = (owner: Pick<Owner, 'kind'>) =>
  owner.kind === 'website' || owner.kind === 'creator';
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
    db.exec(`
      CREATE TABLE IF NOT EXISTS members(child TEXT PRIMARY KEY, parent TEXT NOT NULL REFERENCES owners(id),label TEXT NOT NULL) STRICT;
      CREATE INDEX IF NOT EXISTS by_parent ON members(parent);
      CREATE TABLE IF NOT EXISTS selected(parent TEXT PRIMARY KEY,child TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS pages(workspace TEXT PRIMARY KEY,token TEXT UNIQUE,data TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS week_links(workspace TEXT PRIMARY KEY,digest TEXT UNIQUE NOT NULL,week TEXT NOT NULL,expires INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS visits(owner TEXT,day TEXT,way TEXT,PRIMARY KEY(owner,day,way)) STRICT;
      CREATE TABLE IF NOT EXISTS shares(workspace TEXT,viewer TEXT,PRIMARY KEY(workspace,viewer)) STRICT;
      CREATE TABLE IF NOT EXISTS registrations(email TEXT PRIMARY KEY) STRICT;
      CREATE TABLE IF NOT EXISTS addresses(original TEXT PRIMARY KEY,address TEXT UNIQUE NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS confirmations(owner TEXT PRIMARY KEY,digest TEXT,action TEXT,issued INTEGER,attempts INTEGER) STRICT;
      CREATE TABLE IF NOT EXISTS plans(owner TEXT PRIMARY KEY,customer TEXT UNIQUE,subscription TEXT,active INTEGER DEFAULT 0,updated INTEGER DEFAULT 0) STRICT;
      CREATE TABLE IF NOT EXISTS quotas(id TEXT,kind TEXT,day TEXT,count INTEGER,PRIMARY KEY(id,kind)) STRICT;
      CREATE TABLE IF NOT EXISTS links(workspace TEXT PRIMARY KEY,language TEXT DEFAULT 'en',reviewWeeks INTEGER DEFAULT 4,notify INTEGER DEFAULT 0,threshold INTEGER DEFAULT 7,quiet INTEGER DEFAULT 0,closed TEXT DEFAULT '[]',stop INTEGER DEFAULT 0) STRICT;
      CREATE TABLE IF NOT EXISTS daily(workspace TEXT,source TEXT,metric TEXT,tag TEXT,day TEXT,count INTEGER,revision INTEGER,PRIMARY KEY(workspace,source,metric,tag,day)) STRICT;
      CREATE TABLE IF NOT EXISTS snapshots(workspace TEXT,source TEXT,data TEXT,PRIMARY KEY(workspace,source)) STRICT;
      CREATE TABLE IF NOT EXISTS jobs(workspace TEXT,source TEXT,enabled INTEGER,due INTEGER,last INTEGER,issue TEXT,PRIMARY KEY(workspace,source)) STRICT;
      CREATE INDEX IF NOT EXISTS jobs_due ON jobs(enabled,due);
      CREATE TABLE IF NOT EXISTS public_targets(workspace TEXT,source TEXT,key TEXT,PRIMARY KEY(workspace,source)) STRICT;
      CREATE TABLE IF NOT EXISTS public_reports(key TEXT PRIMARY KEY,report TEXT,observed INTEGER,expires INTEGER) STRICT;
      CREATE INDEX IF NOT EXISTS public_expiry ON public_reports(expires);
      CREATE TABLE IF NOT EXISTS public_waits(source TEXT PRIMARY KEY,until INTEGER) STRICT;
      CREATE TABLE IF NOT EXISTS github_attempts(sent INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS campaigns(workspace TEXT,tag TEXT,source TEXT,medium TEXT,path TEXT,PRIMARY KEY(workspace,tag)) STRICT;
      CREATE TABLE IF NOT EXISTS favorites(workspace TEXT,source TEXT,url TEXT,until INTEGER,PRIMARY KEY(workspace,source,url)) STRICT;
      CREATE TABLE IF NOT EXISTS dismissed(workspace TEXT,source TEXT,url TEXT,until INTEGER,PRIMARY KEY(workspace,source,url)) STRICT;
      CREATE TABLE IF NOT EXISTS authorizations(workspace TEXT PRIMARY KEY,token TEXT,client TEXT) STRICT;
      CREATE TABLE IF NOT EXISTS credentials(workspace TEXT,source TEXT,data TEXT NOT NULL,PRIMARY KEY(workspace,source)) STRICT;
      CREATE TABLE IF NOT EXISTS consent(workspace TEXT PRIMARY KEY,state TEXT,session TEXT,issued INTEGER,verifier TEXT) STRICT;
      CREATE TABLE IF NOT EXISTS removal(owner TEXT PRIMARY KEY,requested INTEGER) STRICT;
      CREATE TABLE IF NOT EXISTS deliveries(workspace TEXT,key TEXT,received INTEGER,PRIMARY KEY(workspace,key)) STRICT;
      CREATE TABLE IF NOT EXISTS mappings(workspace TEXT,field TEXT,source TEXT,metric TEXT,tag TEXT,starts TEXT,PRIMARY KEY(workspace,field)) STRICT;
      CREATE TABLE IF NOT EXISTS edits(workspace TEXT,source TEXT,metric TEXT,tag TEXT,day TEXT,prior INTEGER,revision INTEGER,PRIMARY KEY(workspace,source,metric,tag,day)) STRICT;
      CREATE INDEX IF NOT EXISTS daily_range ON daily(workspace,day);
      CREATE INDEX IF NOT EXISTS daily_expiry ON daily(day);
    `);
    contentSchema(db);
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
    readonly services: Services = {},
  ) {}
  primary(id: string) {
    return String(
      this.db.prepare('SELECT parent FROM members WHERE child=?').get(id)?.parent ?? id,
    );
  }
  rootEmail(id: string) {
    return String(
      this.db.prepare('SELECT email FROM owners WHERE id=?').get(this.primary(id))?.email ?? '',
    );
  }
  address(id: string) {
    const email = this.rootEmail(id);
    return String(
      this.db.prepare('SELECT address FROM addresses WHERE original=?').get(email)?.address ??
        email,
    );
  }
  permitted(email: string) {
    return (
      this.invites.has(email) ||
      !!(
        this.services.signupLimit &&
        this.db.prepare('SELECT 1 FROM registrations WHERE email=?').get(email)
      )
    );
  }
  active(id: string) {
    const row = this.db
      .prepare(
        'SELECT o.email FROM owners o LEFT JOIN members m ON m.child=? WHERE o.id=COALESCE(m.parent,?) AND NOT EXISTS(SELECT 1 FROM removal r WHERE r.owner=o.id)',
      )
      .get(id, id);
    return !!row && this.permitted(String(row.email));
  }
  private login(email: string) {
    if (this.db.prepare('SELECT 1 FROM addresses WHERE original=?').get(email)) return;
    const alias = this.db.prepare('SELECT original FROM addresses WHERE address=?').get(email);
    if (alias && this.invites.has(email)) return;
    const original = String(alias?.original ?? email);
    if (!mailbox(original)) return;
    if (
      this.db
        .prepare('SELECT 1 FROM removal r JOIN owners o ON o.id=r.owner WHERE o.email=?')
        .get(original)
    )
      return;
    if (this.permitted(original)) return original;
    const limit = this.services.signupLimit;
    if (!limit || alias || this.db.prepare('SELECT 1 FROM owners WHERE email=?').get(email)) return;
    if (Number(this.db.prepare('SELECT count(*) n FROM registrations').get()?.n) >= limit) return;
    return email;
  }
  spend(id: string, kind: string, now: number, limit: number) {
    const day = new Date(now).toISOString().slice(0, 10);
    return !!this.db
      .prepare(
        'INSERT INTO quotas VALUES(?,?,?,1) ON CONFLICT(id,kind) DO UPDATE SET day=excluded.day,count=CASE WHEN day=excluded.day THEN count+1 ELSE 1 END WHERE day<>excluded.day OR count<?',
      )
      .run(id, kind, day, limit).changes;
  }
  paid(id: string) {
    return !!this.db.prepare('SELECT active FROM plans WHERE owner=?').get(this.primary(id))
      ?.active;
  }
  async request(email: string, now: number) {
    if (!this.login(email)) return;
    if (!this.invites.has(email) && this.services.signupLimit) {
      this.db.prepare('DELETE FROM codes WHERE issued<?').run(now - 86400000);
      if (
        !this.spend(
          'public',
          'signins',
          now,
          Math.min(2000, Math.max(30, this.services.signupLimit * 4)),
        )
      )
        return;
    }
    const code = secret();
    // Admission precedes storage. Do not refresh an existing code on rapid retries.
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
    const username = this.login(email);
    if (!username) return;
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
      if (!this.permitted(username))
        this.db.prepare('INSERT INTO registrations VALUES(?)').run(username);
      this.db
        .prepare(
          'INSERT INTO owners(email,id,session,expires) VALUES(?,?,?,?) ON CONFLICT(email) DO UPDATE SET session=excluded.session,expires=excluded.expires',
        )
        .run(username, randomUUID(), hash(session), now + 86400000);
      this.db
        .prepare('DELETE FROM selected WHERE parent=(SELECT id FROM owners WHERE email=?)')
        .run(username);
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
    if (row && this.active(row.id)) {
      const child = this.db
        .prepare(
          'SELECT o.* FROM selected s JOIN members m ON m.parent=s.parent AND m.child=s.child JOIN owners o ON o.id=m.child WHERE s.parent=?',
        )
        .get(row.id) as unknown as Owner | undefined;
      return child ?? row;
    }
    return;
  }
  logout(session: string) {
    this.db
      .prepare('UPDATE owners SET session=NULL,expires=NULL WHERE session=?')
      .run(hash(session));
  }
}
