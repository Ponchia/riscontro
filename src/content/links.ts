import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import * as z from 'zod/mini';
import { RiscontroError } from '../errors.js';
import { addDays, day } from '../time.js';
import { plainTitle, platformLabel } from './platforms.js';

/**
 * Links that an owner puts in posts, and the results that came back through
 * them. The booking or form service repeats the name in the link, so nobody is
 * followed and no script runs on the owner's site. Only daily counts are kept.
 */
export function linkSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS content_links(workspace TEXT,tag TEXT,label TEXT NOT NULL,platform TEXT NOT NULL,url TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(workspace,tag)) STRICT;
    CREATE TABLE IF NOT EXISTS content_results(workspace TEXT,source TEXT,tag TEXT,day TEXT,count INTEGER NOT NULL,PRIMARY KEY(workspace,source,tag,day)) STRICT;
    CREATE TABLE IF NOT EXISTS content_link_days(workspace TEXT,source TEXT,first TEXT NOT NULL,last TEXT NOT NULL,PRIMARY KEY(workspace,source)) STRICT;
    CREATE TABLE IF NOT EXISTS content_link_past(workspace TEXT,name TEXT,PRIMARY KEY(workspace,name)) STRICT;
    CREATE TABLE IF NOT EXISTS content_link_tests(workspace TEXT,name TEXT,source TEXT,day TEXT NOT NULL,PRIMARY KEY(workspace,name,source)) STRICT;
    CREATE TABLE IF NOT EXISTS content_link_follow(workspace TEXT,tag TEXT,first TEXT NOT NULL,PRIMARY KEY(workspace,tag)) STRICT;
  `);
}
export const linkLimit = 50;
/** Answers to "How did you hear about me?" that are not a place to publish. */
export const heardPlaces = {
  recommendation: 'A recommendation',
  search: 'A search engine or AI assistant',
  event: 'An event or talk',
  elsewhere: 'Somewhere else',
} as const;
const isHeard = (id: string): id is keyof typeof heardPlaces => Object.hasOwn(heardPlaces, id);
const placeLabel = (id: string) => (isHeard(id) ? heardPlaces[id] : platformLabel(id));
const typedIn = 'heard';

const refuse = (message: string) => {
  throw new RiscontroError('CONFIG', message);
};
function read<T extends z.ZodMiniType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new RiscontroError('CONFIG', 'Check the form and try again.');
  return parsed.data;
}
const known = (platform: string) => platform === 'other' || platformLabel(platform) !== 'Other';

/** Stripe drops campaign names after a payment, but keeps this one with the order. */
const stripeName = 'client_reference_id';
const onStripe = (url: URL) => /^(?:buy|book|donate)\.stripe\.com$/.test(url.hostname);

function destination(input: string) {
  const value = input.trim();
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : 'https://' + value);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.'))
    return;
  // One of our own links, pasted back, must not carry its old name along.
  if (url.searchParams.get(stripeName) === url.searchParams.get('utm_campaign'))
    url.searchParams.delete(stripeName);
  for (const key of [...url.searchParams.keys()])
    if (key.toLowerCase().startsWith('utm_')) url.searchParams.delete(key);
  return url;
}
function named(label: string) {
  return (
    label
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 32)
      .replace(/^-|-$/g, '') || 'post'
  );
}
/** The name a test carries. It belongs to the address, because every post that
 * leads there goes through the same form. Results with it are never counted. */
export const testName = (target: string) =>
  'riscontro-test-' + createHash('sha256').update(target).digest('hex').slice(0, 8);
export const isTestName = (name: unknown): name is string =>
  typeof name === 'string' && /^riscontro-test-[a-f0-9]{8}$/.test(name);
/** Typeform fills hidden fields from the part after the #, the others from the query. */
export function taggedUrl(target: string, tag: string, platform: string) {
  const url = new URL(target);
  const values = { utm_source: platform, utm_medium: 'post', utm_campaign: tag };
  for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  if (onStripe(url)) url.searchParams.set(stripeName, tag);
  if (/(?:^|\.)typeform\.com$/.test(url.hostname)) url.hash = 'utm_campaign=' + tag;
  return url.href;
}
export function addLink(db: DatabaseSync, workspace: string, input: unknown, today: string) {
  const { url, label, platform, after } = read(
    z.strictObject({
      url: z.optional(z.string().check(z.maxLength(600))),
      /** The link this one follows. Both lead to the same address, so they can be compared. */
      after: z.optional(z.string().check(z.maxLength(60))),
      label: z.string().check(z.maxLength(80)),
      platform: z.string().check(z.maxLength(20)),
    }),
    input,
  );
  const title = plainTitle(label, '');
  const same = after === undefined ? undefined : linkTarget(db, workspace, after);
  if (after !== undefined && !same) return refuse('The link of the first post was deleted.');
  const target = same ? new URL(same) : destination(url ?? '');
  if (!title) return refuse('Give this link a name, such as the title of the post.');
  if (!target) return refuse('Paste the https address of your booking page, form or shop.');
  // Your own systems may rely on this reference. We never replace it.
  if (onStripe(target) && target.searchParams.has(stripeName))
    return refuse('This payment link already has a client_reference_id. Paste it without one.');
  if (!known(platform)) return refuse('Choose where you will share the link.');
  const taken = linkTags(db, workspace);
  if (taken.size >= linkLimit) return refuse('Remove a link you no longer use first.');
  // A deleted link still works for people who have it. Its name must not
  // hand those results to a new post.
  const past = db.prepare('SELECT 1 FROM content_link_past WHERE workspace=? AND name=?');
  const base = named(title);
  let tag = base;
  for (
    let n = 2;
    isTestName(tag) || taken.has(tag) || past.get(workspace, pastName(workspace, tag));
    n++
  )
    tag = base + '-' + n;
  db.prepare('INSERT INTO content_links VALUES(?,?,?,?,?,?)').run(
    workspace,
    tag,
    title,
    platform,
    target.href,
    today,
  );
  if (after !== undefined)
    db.prepare('INSERT INTO content_link_follow VALUES(?,?,?)').run(workspace, tag, after);
  return { url: taggedUrl(target.href, tag, platform) };
}
/** Enough to recognize a name again. The name itself comes from a title and is deleted. */
const pastName = (workspace: string, tag: string) =>
  createHash('sha256')
    .update(workspace + '|' + tag)
    .digest('hex');
export function removeLink(db: DatabaseSync, workspace: string, tag: string) {
  if (linkTags(db, workspace).has(tag))
    db.prepare('INSERT OR IGNORE INTO content_link_past VALUES(?,?)').run(
      workspace,
      pastName(workspace, tag),
    );
  const target = linkTarget(db, workspace, tag);
  db.prepare('DELETE FROM content_links WHERE workspace=? AND tag=?').run(workspace, tag);
  db.prepare('DELETE FROM content_link_follow WHERE workspace=?1 AND (tag=?2 OR first=?2)').run(
    workspace,
    tag,
  );
  if (
    target &&
    !db.prepare('SELECT 1 FROM content_links WHERE workspace=? AND url=?').get(workspace, target)
  )
    db.prepare('DELETE FROM content_link_tests WHERE workspace=? AND name=?').run(
      workspace,
      testName(target),
    );
  db.prepare('DELETE FROM content_results WHERE workspace=? AND tag=? AND source<>?').run(
    workspace,
    tag,
    typedIn,
  );
}
export function linkTarget(db: DatabaseSync, workspace: string, tag: string) {
  const row = db
    .prepare('SELECT url FROM content_links WHERE workspace=? AND tag=?')
    .get(workspace, tag);
  return row && String(row.url);
}
/** Remembers which addresses returned the name of a test, and when. */
export function saveLinkTests(
  db: DatabaseSync,
  workspace: string,
  source: string,
  tests: ReadonlyMap<string, string>,
) {
  if (!tests.size) return;
  const own = new Set(
    db
      .prepare('SELECT DISTINCT url FROM content_links WHERE workspace=?')
      .all(workspace)
      .map((row) => testName(String(row.url))),
  );
  const save = db.prepare(
    `INSERT INTO content_link_tests VALUES(?,?,?,?)
     ON CONFLICT(workspace,name,source) DO UPDATE SET day=max(day,excluded.day)`,
  );
  for (const [name, day] of tests) if (own.has(name)) save.run(workspace, name, source, day);
}
export const linkTags = (db: DatabaseSync, workspace: string) =>
  new Set(
    db
      .prepare('SELECT tag FROM content_links WHERE workspace=?')
      .all(workspace)
      .map((row) => String(row.tag)),
  );
/** Replaces the whole period, because a booking can be cancelled later. */
export function saveLinkResults(
  db: DatabaseSync,
  workspace: string,
  source: string,
  results: { from: string; to: string; rows: { tag: string; day: string; count: number }[] },
) {
  const tags = linkTags(db, workspace);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      'DELETE FROM content_results WHERE workspace=? AND source=? AND day BETWEEN ? AND ?',
    ).run(workspace, source, results.from, results.to);
    const insert = db.prepare('INSERT INTO content_results VALUES(?,?,?,?,?)');
    for (const { tag, day, count } of results.rows)
      if (tags.has(tag) && count) insert.run(workspace, source, tag, day, count);
    // Days that were read in full, without a gap. Outside them a zero is unknown.
    db.prepare(
      `INSERT INTO content_link_days VALUES(?1,?2,?3,?4) ON CONFLICT(workspace,source) DO UPDATE SET
       first=CASE WHEN date(last,'+1 day')>=excluded.first THEN min(first,excluded.first) ELSE excluded.first END,
       last=max(last,excluded.last)`,
    ).run(workspace, source, results.from, results.to);
    db.exec('COMMIT');
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}
/** What people said when asked. A second entry for the same week corrects the first. */
export function saveHeard(db: DatabaseSync, workspace: string, input: unknown, today: string) {
  const { week, place, count } = read(
    z.strictObject({
      week: z.string().check(z.maxLength(10)),
      place: z.string().check(z.maxLength(20)),
      count: z.int().check(z.gte(0), z.lte(10000)),
    }),
    input,
  );
  let from;
  try {
    from = day(week);
  } catch {
    return refuse('Choose a week.');
  }
  if (
    new Date(from + 'T00:00Z').getUTCDay() !== 1 ||
    from > today ||
    from < addDays(today, -371) ||
    !(isHeard(place) || known(place))
  )
    return refuse('Choose a week from the last year and where they found you.');
  if (count)
    db.prepare('INSERT OR REPLACE INTO content_results VALUES(?,?,?,?,?)').run(
      workspace,
      typedIn,
      place,
      from,
      count,
    );
  else
    db.prepare(
      'DELETE FROM content_results WHERE workspace=? AND source=? AND tag=? AND day=?',
    ).run(workspace, typedIn, place, from);
}
export interface LinkReport {
  links: {
    tag: string;
    label: string;
    platform: string;
    where: string;
    /** Where the link leads, and the same address with the name added. */
    target: string;
    url: string;
    created: string;
    /** Null when no service has told us about links since this one was made. */
    count: number | null;
    /** The same address with a name that is left out of every count. */
    test: string;
    /** The day of the last test that came back with its name. */
    tested: string | null;
  }[];
  /** Results through any link in this period. */
  through: number;
  /** For each service, the days in this period whose links were read, and the results through a link. */
  read: Record<string, { through: number; first: string; last: string }>;
  heard: { place: string; label: string; count: number }[];
}
export function linkReport(
  db: DatabaseSync,
  workspace: string,
  from: string,
  to: string,
  /** Only services that count the owner's present goal. Bookings and sales do not add up. */
  sources: readonly string[],
): LinkReport {
  const counts = db.prepare(
    `SELECT source,tag,SUM(count) AS count FROM content_results
     WHERE workspace=? AND day BETWEEN ? AND ? GROUP BY source,tag`,
  );
  const results = counts.all(workspace, from, to).map((row) => ({
    source: String(row.source),
    tag: String(row.tag),
    count: Number(row.count),
  }));
  const spans = db
    .prepare('SELECT source,first,last FROM content_link_days WHERE workspace=?')
    .all(workspace)
    .map((row) => ({
      source: String(row.source),
      first: String(row.first),
      last: String(row.last),
    }))
    .filter(({ source, first, last }) => sources.includes(source) && first <= to && last >= from);
  const byTag = new Map<string, number>();
  const within = db.prepare(
    'SELECT SUM(count) AS n FROM content_results WHERE workspace=? AND source=? AND day BETWEEN ? AND ?',
  );
  const read: LinkReport['read'] = Object.fromEntries(
    spans.map(({ source, first, last }) => {
      const span = { first: first > from ? first : from, last: last < to ? last : to };
      const through = Number(within.get(workspace, source, span.first, span.last)?.n ?? 0);
      return [source, { through, ...span }];
    }),
  );
  const tested = new Map<string, string>();
  for (const row of db
    .prepare('SELECT name,source,day FROM content_link_tests WHERE workspace=? ORDER BY day')
    .all(workspace))
    if (sources.includes(String(row.source))) tested.set(String(row.name), String(row.day));
  for (const { source, tag, count } of results)
    if (sources.includes(source)) byTag.set(tag, (byTag.get(tag) ?? 0) + count);
  const links = db
    .prepare(
      'SELECT tag,label,platform,url,created FROM content_links WHERE workspace=? ORDER BY created DESC,rowid DESC',
    )
    .all(workspace)
    .map((row) => {
      const tag = String(row.tag),
        platform = String(row.platform);
      return {
        tag,
        label: String(row.label),
        platform,
        where: platformLabel(platform),
        target: String(row.url),
        url: taggedUrl(String(row.url), tag, platform),
        created: String(row.created),
        count: byTag.get(tag) ?? (spans.some(({ last }) => last >= String(row.created)) ? 0 : null),
        test: taggedUrl(String(row.url), testName(String(row.url)), 'test'),
        tested: tested.get(testName(String(row.url))) ?? null,
      };
    })
    .sort((a, b) => (b.count ?? -1) - (a.count ?? -1));
  return {
    links,
    through: links.reduce((sum, link) => sum + (link.count ?? 0), 0),
    read,
    heard: results
      .filter(({ source }) => source === typedIn)
      .map(({ tag, count }) => ({ place: tag, label: placeLabel(tag), count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  };
}
export interface FollowUp {
  tag: string;
  label: string;
  created: string;
  first: { tag: string; label: string };
  /** When the new link has been out for a full week. */
  ready: string;
  /** Results of both links over the same number of days since each was made. */
  compared: { days: number; first: number; next: number } | null;
}
const leastDays = 7,
  mostDays = 28;
/** A second post for the same offer, beside the one that worked. Newest first. */
export function followUps(
  db: DatabaseSync,
  workspace: string,
  sources: readonly string[],
): FollowUp[] {
  const spans = db
    .prepare('SELECT source,first,last FROM content_link_days WHERE workspace=?')
    .all(workspace)
    .map((row) => ({
      source: String(row.source),
      first: String(row.first),
      last: String(row.last),
    }))
    .filter(({ source }) => sources.includes(source));
  const seen = db.prepare(
    `SELECT source FROM content_results WHERE workspace=?1 AND tag IN (?2,?3)
     UNION SELECT source FROM content_link_tests WHERE workspace=?1 AND name=?4`,
  );
  const within = db.prepare(
    'SELECT SUM(count) AS n FROM content_results WHERE workspace=? AND source=? AND tag=? AND day BETWEEN ? AND ?',
  );
  return db
    .prepare(
      `SELECT n.tag,n.label,n.url,n.created,o.tag AS firstTag,o.label AS firstLabel,o.created AS firstMade
       FROM content_link_follow f JOIN content_links n ON n.workspace=f.workspace AND n.tag=f.tag
       JOIN content_links o ON o.workspace=f.workspace AND o.tag=f.first
       WHERE f.workspace=? ORDER BY n.created DESC,n.rowid DESC`,
    )
    .all(workspace)
    .map((row) => {
      const tag = String(row.tag),
        created = String(row.created),
        firstTag = String(row.firstTag),
        firstMade = String(row.firstMade);
      // Only services that have shown this offer. Without any sign, all that count the goal.
      const known = seen
        .all(workspace, tag, firstTag, testName(String(row.url)))
        .map((entry) => String(entry.source))
        .filter((source) => sources.includes(source));
      const used = known.length ? spans.filter(({ source }) => known.includes(source)) : spans;
      const full =
        used.length > 0 &&
        used.length >= known.length &&
        used.every(({ first }) => first <= firstMade);
      const last = used.map((span) => span.last).sort()[0] ?? '';
      const days = full
        ? Math.min(mostDays, (Date.parse(last) - Date.parse(created)) / 86400000 + 1)
        : 0;
      const sum = (name: string, from: string) =>
        used.reduce(
          (total, { source }) =>
            total +
            Number(within.get(workspace, source, name, from, addDays(from, days - 1))?.n ?? 0),
          0,
        );
      return {
        tag,
        label: String(row.label),
        created,
        first: { tag: firstTag, label: String(row.firstLabel) },
        ready: addDays(created, leastDays),
        compared:
          days >= leastDays
            ? { days, first: sum(firstTag, firstMade), next: sum(tag, created) }
            : null,
      };
    });
}
export function exportLinks(db: DatabaseSync, workspace: string) {
  return {
    links: db
      .prepare(
        'SELECT tag,label,platform,url,created FROM content_links WHERE workspace=? ORDER BY created,tag',
      )
      .all(workspace),
    followUps: db
      .prepare('SELECT tag,first FROM content_link_follow WHERE workspace=? ORDER BY tag')
      .all(workspace),
    results: db
      .prepare(
        'SELECT source,tag,day,count FROM content_results WHERE workspace=? ORDER BY day,source,tag',
      )
      .all(workspace),
  };
}
