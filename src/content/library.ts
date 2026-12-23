import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import * as z from 'zod/mini';
import { invariant, RiscontroError } from '../errors.js';
import type { Fetcher } from '../http.js';
import { csvCell } from '../report-export.js';
import { addDays, dateInZone, day } from '../time.js';
import { isKeyed, keyedAudience, readKeyed, type KeyedId } from './keyed.js';
import {
  contentMetrics,
  isPlatform,
  manualPlatforms,
  parseHandle,
  plainTitle,
  publicLink,
  keyedLabels,
  readAudience,
  readPlatform,
  type ContentMetric,
  type Counts,
} from './platforms.js';
import { adviceSchema, exportAdvice, forgetAdvice } from './advice.js';
import { exportLinks, forgetLinkPosts, linkSchema, saveLinkPosts } from './links.js';

const oneDay = 86400000;
export const contentLimits = { accounts: 10, items: 2000, rows: 200 } as const;

export function contentSchema(db: DatabaseSync) {
  adviceSchema(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS content_accounts(workspace TEXT,platform TEXT,handle TEXT,due INTEGER NOT NULL,checked INTEGER,issue TEXT,name TEXT,PRIMARY KEY(workspace,platform,handle)) STRICT;
    CREATE INDEX IF NOT EXISTS content_due ON content_accounts(due);
    CREATE TABLE IF NOT EXISTS content_audience(workspace TEXT,platform TEXT,handle TEXT,day TEXT,value INTEGER NOT NULL,PRIMARY KEY(workspace,platform,handle,day)) STRICT;
    CREATE TABLE IF NOT EXISTS content_items(workspace TEXT,id TEXT,platform TEXT NOT NULL,handle TEXT NOT NULL,url TEXT NOT NULL,title TEXT NOT NULL,format TEXT NOT NULL,topic TEXT NOT NULL,published TEXT NOT NULL,seen TEXT NOT NULL,PRIMARY KEY(workspace,id)) STRICT;
    CREATE INDEX IF NOT EXISTS content_published ON content_items(workspace,published);
    CREATE INDEX IF NOT EXISTS content_link ON content_items(workspace,platform,url);
    CREATE TABLE IF NOT EXISTS content_readings(workspace TEXT,item TEXT,metric TEXT,day TEXT,value INTEGER NOT NULL,PRIMARY KEY(workspace,item,metric,day)) STRICT;
  `);
  linkSchema(db);
  // Libraries from before 2026-12-22 have no account names.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('content_accounts') WHERE name='name'").get())
    db.exec('ALTER TABLE content_accounts ADD COLUMN name TEXT');
  // Nor the latest counts beside each post, nor counts by age. The second fills in over time.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('content_items') WHERE name='early'").get())
    db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE content_items ADD COLUMN early TEXT NOT NULL DEFAULT '';
      ALTER TABLE content_items ADD COLUMN counts TEXT NOT NULL DEFAULT '';
      UPDATE content_items SET counts=(SELECT json_group_object(metric,value) FROM
        (SELECT r.metric,r.value,MAX(r.day) FROM content_readings r
         WHERE r.workspace=content_items.workspace AND r.item=content_items.id GROUP BY r.metric));
      COMMIT;
    `);
}
function atomic<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}
const identify = (...parts: string[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);

export interface Account {
  platform: string;
  handle: string;
  due: number;
  checked: number | null;
  issue: string | null;
  name: string | null;
}
export function contentAccounts(db: DatabaseSync, workspace: string) {
  return db
    .prepare(
      'SELECT platform,handle,due,checked,issue,name FROM content_accounts WHERE workspace=? ORDER BY platform,handle',
    )
    .all(workspace) as unknown as Account[];
}
export function followAccount(
  db: DatabaseSync,
  workspace: string,
  platform: string,
  input: string,
  now: Date,
) {
  return follow(db, workspace, platform, parseHandle(platform, input), null, now);
}
/** The service itself returned these identifiers for the owner's key. */
export function followKeyed(
  db: DatabaseSync,
  workspace: string,
  platform: KeyedId,
  account: { handle: string; name: string },
  now: Date,
) {
  return follow(db, workspace, platform, account.handle, account.name, now);
}
function follow(
  db: DatabaseSync,
  workspace: string,
  platform: string,
  handle: string,
  name: string | null,
  now: Date,
) {
  const current = contentAccounts(db, workspace);
  if (current.some((a) => a.platform === platform && a.handle === handle))
    return { platform, handle };
  if (current.length >= contentLimits.accounts)
    throw new RiscontroError(
      'ROW_LIMIT',
      'Follow up to ' + contentLimits.accounts + ' accounts. Remove one first.',
    );
  db.prepare(
    'INSERT INTO content_accounts(workspace,platform,handle,due,name) VALUES(?,?,?,?,?)',
  ).run(workspace, platform, handle, +now, name);
  return { platform, handle };
}
/** History stays unless the owner asks to remove the posts as well. */
export function unfollowAccount(
  db: DatabaseSync,
  workspace: string,
  platform: string,
  handle: string,
  erase = false,
) {
  return atomic(db, () => {
    const removed = db
      .prepare('DELETE FROM content_accounts WHERE workspace=? AND platform=? AND handle=?')
      .run(workspace, platform, handle).changes;
    if (erase) {
      db.prepare('DELETE FROM content_audience WHERE workspace=? AND platform=? AND handle=?').run(
        workspace,
        platform,
        handle,
      );
      db.prepare(
        'DELETE FROM content_readings WHERE workspace=? AND item IN (SELECT id FROM content_items WHERE workspace=? AND platform=? AND handle=?)',
      ).run(workspace, workspace, platform, handle);
      db.prepare('DELETE FROM content_items WHERE workspace=? AND platform=? AND handle=?').run(
        workspace,
        platform,
        handle,
      );
      forgetAdvice(db, workspace);
      forgetLinkPosts(db, workspace);
    }
    return removed > 0;
  });
}

interface Entry {
  id: string;
  platform: string;
  handle: string;
  url: string;
  title: string;
  format: string;
  topic: string;
  published: string;
  counts: Counts;
  names?: string[];
}
/** Counts by whole days since publication, only for days on which we looked. */
export type Early = Partial<Record<ContentMetric, Record<number, number>>>;
/** One day of slack after the first week, in case a check was missed. */
const earlyDays = 8;
const unpack = <T extends object>(value: unknown) => (value ? JSON.parse(String(value)) : {}) as T;
/** Whole days. Both dates come from this library, so they are valid. */
export const age = (published: string, seen: string) =>
  Math.round((Date.parse(seen) - Date.parse(published)) / oneDay);

/** Caller owns the transaction. */
function record(db: DatabaseSync, workspace: string, entries: Entry[], observed: string) {
  const known = db.prepare(
    'SELECT published,seen,early,counts FROM content_items WHERE workspace=? AND id=?',
  );
  const total = db.prepare('SELECT count(*) n FROM content_items WHERE workspace=?');
  const save = db.prepare(
    // An empty topic may be filled by the platform. A chosen topic is never replaced.
    `INSERT INTO content_items(workspace,id,platform,handle,url,title,format,topic,published,seen,early,counts) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(workspace,id) DO UPDATE SET
     title=CASE WHEN excluded.title='' THEN content_items.title ELSE excluded.title END,url=excluded.url,format=excluded.format,seen=MAX(seen,excluded.seen),
     early=excluded.early,counts=excluded.counts,topic=CASE WHEN content_items.topic='' THEN excluded.topic ELSE content_items.topic END`,
  );
  const latest = db.prepare(
    'SELECT value FROM content_readings WHERE workspace=? AND item=? AND metric=? AND day<=? ORDER BY day DESC LIMIT 1',
  );
  const reading = db.prepare('INSERT OR REPLACE INTO content_readings VALUES(?,?,?,?,?)');
  let stored = Number(total.get(workspace)?.n),
    added = 0;
  for (const entry of entries) {
    const before = known.get(workspace, entry.id);
    if (!before) {
      if (stored >= contentLimits.items)
        throw new RiscontroError(
          'ROW_LIMIT',
          'This workspace holds ' + contentLimits.items + ' posts. Remove an account first.',
        );
      stored++;
      added++;
    }
    let early = String(before?.early ?? '');
    const days = age(String(before?.published ?? entry.published), observed);
    if (days >= 0 && days <= earlyDays && Object.keys(entry.counts).length) {
      const byAge = unpack<Early>(early);
      for (const metric of contentMetrics) {
        const value = entry.counts[metric];
        if (value !== undefined) (byAge[metric] ??= {})[days] = value;
      }
      early = JSON.stringify(byAge);
    }
    save.run(
      workspace,
      entry.id,
      entry.platform,
      entry.handle,
      entry.url,
      entry.title,
      entry.format,
      entry.topic,
      entry.published,
      observed,
      early,
      // A count that is missing today keeps its last known value.
      JSON.stringify(
        observed >= String(before?.seen ?? '')
          ? { ...unpack<Counts>(before?.counts), ...entry.counts }
          : { ...entry.counts, ...unpack<Counts>(before?.counts) },
      ),
    );
    for (const metric of contentMetrics) {
      const value = entry.counts[metric];
      if (value === undefined) continue;
      // Store changes only. `seen` proves that an unchanged count was checked.
      if (latest.get(workspace, entry.id, metric, observed)?.value !== value)
        reading.run(workspace, entry.id, metric, observed, value);
    }
  }
  return added;
}

/** A post the owner imported before following its account becomes that account's own
 * post, with its counts and history. Otherwise it would be stored and compared twice.
 * Caller owns the transaction. */
function adopt(db: DatabaseSync, workspace: string, entries: Entry[]) {
  const known = db.prepare('SELECT 1 FROM content_items WHERE workspace=? AND id=?');
  const imported = db.prepare(
    "SELECT id FROM content_items WHERE workspace=? AND platform=? AND url=? AND handle=''",
  );
  const post = db.prepare('UPDATE content_items SET id=?,handle=? WHERE workspace=? AND id=?');
  const readings = db.prepare('UPDATE content_readings SET item=? WHERE workspace=? AND item=?');
  const answers = db.prepare(
    "UPDATE content_advice SET key=substr(key,1,instr(key,':'))||?1 WHERE workspace=?2 AND key IN ('follow:'||?3,'pace:'||?3,'again:'||?3)",
  );
  const links = db.prepare('UPDATE content_link_posts SET item=? WHERE workspace=? AND item=?');
  // Feed entries without a link of their own all get the site's address.
  const uses = new Map<string, number>();
  for (const { url } of entries) uses.set(url, (uses.get(url) ?? 0) + 1);
  for (const { id, platform, handle, url } of entries) {
    if (!url || uses.get(url) !== 1 || known.get(workspace, id)) continue;
    const before = imported.get(workspace, platform, url)?.id;
    if (before === undefined) continue;
    post.run(id, handle, workspace, before);
    readings.run(id, workspace, before);
    answers.run(id, workspace, before);
    links.run(id, workspace, before);
  }
}

async function readAccount(
  platform: string,
  handle: string,
  now: Date,
  fetcher?: Fetcher,
  secret?: string,
  named?: (name: string) => void,
) {
  if (isKeyed(platform)) {
    if (!secret)
      throw new RiscontroError('AUTH', 'The key for this account is missing. Connect it again.');
    return readKeyed(platform, handle, secret, now, fetcher);
  }
  invariant(isPlatform(platform), 'Unsupported platform.');
  return readPlatform(platform, handle, fetcher, named);
}
/** Extra detail. Posts are still saved when a platform withholds it. */
async function followers(
  platform: string,
  handle: string,
  fetcher?: Fetcher,
  secret?: string,
): Promise<number | undefined> {
  try {
    if (isKeyed(platform))
      return secret ? await keyedAudience(platform, handle, secret, fetcher) : undefined;
    return isPlatform(platform) ? await readAudience(platform, handle, fetcher) : undefined;
  } catch {
    return undefined;
  }
}
export interface Audience {
  day: string;
  value: number;
  /** The first reading in the period, when it is from an earlier day. */
  since: { day: string; value: number } | null;
}
export function audience(
  db: DatabaseSync,
  workspace: string,
  platform: string,
  handle: string,
  from: string,
): Audience | null {
  const read = (order: 'ASC' | 'DESC') =>
    db
      .prepare(
        'SELECT day,value FROM content_audience WHERE workspace=? AND platform=? AND handle=? AND day>=? ORDER BY day ' +
          order +
          ' LIMIT 1',
      )
      .get(workspace, platform, handle, from) as { day: string; value: number } | undefined;
  const latest = read('DESC'),
    first = read('ASC');
  return latest && first
    ? { ...latest, since: first.day < latest.day ? { ...first } : null }
    : null;
}
export interface CheckResult {
  platform: string;
  handle: string;
  status: 'success' | 'failed';
  posts: number;
  added: number;
  message?: string;
}
export async function checkAccount(
  db: DatabaseSync,
  workspace: string,
  account: { platform: string; handle: string },
  now: Date,
  fetcher?: Fetcher,
  /** The owner's own key, for services that need one. */
  secret?: string,
): Promise<CheckResult> {
  const { platform, handle } = account;
  const key = [workspace, platform, handle] as const;
  // Reserve before the request, so a crash cannot repeat it every minute.
  db.prepare(
    "UPDATE content_accounts SET due=?,issue='retry' WHERE workspace=? AND platform=? AND handle=?",
  ).run(+now + oneDay, ...key);
  try {
    const today = dateInZone(now);
    let name: string | undefined;
    const read = await readAccount(platform, handle, now, fetcher, secret, (v) => (name = v));
    const posts = read.filter((post) => post.published <= today);
    const reach = await followers(platform, handle, fetcher, secret);
    const added = atomic(db, () => {
      // The owner may have removed the account while the request was in flight.
      if (
        !db
          .prepare('SELECT 1 FROM content_accounts WHERE workspace=? AND platform=? AND handle=?')
          .get(...key)
      )
        return 0;
      const entries = posts.map(({ key: id, ...post }) => ({
        ...post,
        id: identify(platform, handle, id),
        platform,
        handle,
      }));
      adopt(db, workspace, entries);
      const count = record(db, workspace, entries, today);
      saveLinkPosts(db, workspace, entries);
      if (reach !== undefined)
        db.prepare('INSERT OR REPLACE INTO content_audience VALUES(?,?,?,?,?)').run(
          ...key,
          today,
          reach,
        );
      db.prepare(
        'UPDATE content_accounts SET checked=?,issue=NULL,name=COALESCE(?,name) WHERE workspace=? AND platform=? AND handle=?',
      ).run(+now, name ?? null, ...key);
      return count;
    });
    return { platform, handle, status: 'success', posts: posts.length, added };
  } catch (error) {
    const known = error instanceof RiscontroError;
    const message = known ? error.message : 'Could not read this account.';
    const wait = known ? error.retryAfterSeconds : undefined;
    db.prepare(
      'UPDATE content_accounts SET issue=?,due=MAX(due,?) WHERE workspace=? AND platform=? AND handle=?',
    ).run(message, +now + Math.min(wait ?? 0, 30 * 86400) * 1000, ...key);
    return { platform, handle, status: 'failed', posts: 0, added: 0, message };
  }
}

const amount = z.optional(z.nullable(z.int().check(z.gte(0), z.lte(1e12))));
const row = z.strictObject({
  date: z.string(),
  platform: z.string(),
  title: z.string().check(z.maxLength(400)),
  url: z.optional(z.string().check(z.maxLength(1000))),
  format: z.optional(z.string().check(z.maxLength(40))),
  topic: z.optional(z.string().check(z.maxLength(60))),
  views: amount,
  likes: amount,
  comments: amount,
  shares: amount,
  clicks: amount,
  engagements: amount,
});
const rows = z.array(row).check(z.minLength(1), z.maxLength(contentLimits.rows));
const label = (value: string | undefined) =>
  plainTitle(value ?? '', '')
    .toLowerCase()
    .slice(0, 40);

/** Posts from platforms without a public read. Reimporting a row updates its counts. */
export function importPosts(db: DatabaseSync, workspace: string, input: unknown, now: Date) {
  const parsed = rows.safeParse(input);
  if (!parsed.success)
    throw new RiscontroError(
      'SCHEMA',
      'Check the file. Each row needs a date, a platform, a title and whole counts.',
    );
  const today = dateInZone(now);
  // A followed account may already hold this post under the platform's own number.
  const saved = db.prepare(
    'SELECT id,handle,format FROM content_items WHERE workspace=? AND platform=? AND url=?',
  );
  const entries = new Map<string, Entry>();
  parsed.data.forEach((item, index) => {
    const where = 'Row ' + (index + 1) + ': ';
    const platform = item.platform.trim().toLowerCase();
    if (
      !Object.hasOwn(manualPlatforms, platform) &&
      !Object.hasOwn(keyedLabels, platform) &&
      !isPlatform(platform)
    )
      throw new RiscontroError(
        'SCHEMA',
        where + 'use one of ' + Object.keys(manualPlatforms).join(', ') + '.',
      );
    let published;
    try {
      published = day(item.date);
    } catch {
      throw new RiscontroError('SCHEMA', where + 'write the date as YYYY-MM-DD.');
    }
    if (published > today || published < addDays(today, -3650))
      throw new RiscontroError('SCHEMA', where + 'use a past publication date.');
    const url = item.url?.trim() ? publicLink(item.url.trim()) : '';
    if (url === undefined)
      throw new RiscontroError('SCHEMA', where + 'use a public https link or leave it blank.');
    const title = plainTitle(item.title, '');
    if (!title && !url) throw new RiscontroError('SCHEMA', where + 'add a title or a link.');
    const counts: Counts = {};
    for (const metric of contentMetrics) if (item[metric] != null) counts[metric] = item[metric];
    const same = url ? saved.get(workspace, platform, url) : undefined;
    const id = same
      ? String(same.id)
      : url
        ? identify(platform, 'link', url)
        : identify(platform, 'title', published, title.toLowerCase());
    if (entries.has(id)) throw new RiscontroError('SCHEMA', where + 'this post appears twice.');
    entries.set(id, {
      id,
      platform,
      handle: String(same?.handle ?? ''),
      url,
      title,
      format:
        label(item.format) ||
        String(same?.format ?? (platform === 'newsletter' ? 'issue' : 'post')),
      topic: label(item.topic),
      published,
      counts,
    });
  });
  return atomic(db, () => {
    const added = record(db, workspace, [...entries.values()], today);
    return { added, updated: entries.size - added };
  });
}
export function setTopic(db: DatabaseSync, workspace: string, item: string, topic: string) {
  invariant(topic.length <= 60, 'Use a shorter topic.');
  if (
    !db
      .prepare('UPDATE content_items SET topic=? WHERE workspace=? AND id=?')
      .run(label(topic), workspace, item).changes
  )
    throw new RiscontroError('NOT_FOUND', 'This post is no longer in your library.');
}
/** Some exports have links but no text, so the owner can name those posts. */
export function setTitle(db: DatabaseSync, workspace: string, item: string, title: string) {
  const clean = plainTitle(title, '');
  if (!clean) throw new RiscontroError('CONFIG', 'Write a title.');
  if (
    !db
      .prepare("UPDATE content_items SET title=? WHERE workspace=? AND id=? AND handle=''")
      .run(clean, workspace, item).changes
  )
    throw new RiscontroError('NOT_FOUND', 'Only posts you added yourself can be renamed.');
}
export function removePost(db: DatabaseSync, workspace: string, item: string) {
  atomic(db, () => {
    db.prepare('DELETE FROM content_readings WHERE workspace=? AND item=?').run(workspace, item);
    db.prepare('DELETE FROM content_items WHERE workspace=? AND id=?').run(workspace, item);
    forgetAdvice(db, workspace);
    forgetLinkPosts(db, workspace);
  });
}

export interface LibraryItem extends Entry {
  seen: string;
  early: Early;
}
export function libraryItems(db: DatabaseSync, workspace: string, from: string): LibraryItem[] {
  const items = db
    .prepare(
      'SELECT id,platform,handle,url,title,format,topic,published,seen,early,counts FROM content_items WHERE workspace=? AND published>=? ORDER BY published DESC,id',
    )
    .all(workspace, from) as unknown as (Omit<LibraryItem, 'counts' | 'early'> & {
    early: string;
    counts: string;
  })[];
  return items.map((item) => ({
    ...item,
    early: unpack<Early>(item.early),
    counts: unpack<Counts>(item.counts),
  }));
}
/** The whole library in the layout that the importer reads. */
export function contentCsv(db: DatabaseSync, workspace: string) {
  const header = ['date', 'platform', 'title', 'url', 'format', 'topic', ...contentMetrics];
  const rows = libraryItems(db, workspace, '').map((item) => [
    item.published,
    item.platform,
    item.title,
    item.url,
    item.format,
    item.topic,
    ...contentMetrics.map((metric) => item.counts[metric] ?? null),
  ]);
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
export function exportContent(db: DatabaseSync, workspace: string) {
  return {
    audience: db
      .prepare(
        'SELECT platform,handle,day,value FROM content_audience WHERE workspace=? ORDER BY platform,handle,day',
      )
      .all(workspace),
    accounts: contentAccounts(db, workspace).map(({ platform, handle }) => ({ platform, handle })),
    items: db
      .prepare(
        'SELECT id,platform,url,title,format,topic,published,seen,early FROM content_items WHERE workspace=? ORDER BY published,id',
      )
      .all(workspace),
    readings: db
      .prepare(
        'SELECT item,metric,day,value FROM content_readings WHERE workspace=? ORDER BY item,metric,day',
      )
      .all(workspace),
    ...exportLinks(db, workspace),
    ...exportAdvice(db, workspace),
  };
}
