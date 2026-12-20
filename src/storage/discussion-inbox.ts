import type { Config } from '../config.js';
import { reviewBaseline } from '../discussion-changes.js';
import { RiscontroError } from '../errors.js';
import type { DateRange } from '../time.js';
import type { SqlDriver } from './driver.js';

const networks = new Map([
  ['bluesky', 'Bluesky'],
  ['linkedin', 'LinkedIn'],
  ['reddit', 'Reddit'],
  ['x', 'X'],
  ['youtube', 'YouTube'],
  ['mastodon', 'Mastodon'],
  ['hacker-news', 'Hacker News'],
  ['devto', 'DEV'],
  ['stack-overflow', 'Stack Overflow'],
]);
const filters = ['unanswered', 'promotions', 'exclude-promotions'];
const pageSize = 20;

export function inboxSelection(params: URLSearchParams) {
  const source = params.get('source'),
    filter = params.get('filter'),
    project = params.get('project'),
    page = params.get('page') ?? '1';
  if (
    (source !== null && !networks.has(source)) ||
    (filter !== null && !filters.includes(filter)) ||
    (project !== null && !/^[a-z][a-z0-9_-]{0,63}$/.test(project)) ||
    !/^[1-9]\d{0,3}$/.test(page) ||
    Number(page) > 5000
  )
    throw new RiscontroError('CONFIG', 'Invalid discussion source, filter, project or page.');
  return { source, filter, project, page: Number(page) };
}

// Decode project bindings once per request. Keep intervals separate so
// multiple bindings cannot multiply posts or bridge gaps in attribution.
// Materialize the narrow match set once for both the totals and the page.
// Only the page returns full titles and links to the caller.
const inboxSQL = `WITH projects AS MATERIALIZED (
 SELECT key AS project_index, 'mention:' || json_extract(value,'$.id') AS prefix,
   json_extract(value,'$.bindings') AS bindings FROM json_each(?)
), intervals AS MATERIALIZED (
 SELECT p.project_index, json_extract(b.value,'$[0]') AS resource_id,
   json_extract(b.value,'$[1]') AS first_day, json_extract(b.value,'$[2]') AS last_day
 FROM projects p CROSS JOIN json_each(p.bindings) b
), scoped AS MATERIALIZED (
 SELECT a.rowid AS rid, a.id, a.date, p.project_index,
   CASE WHEN a.title GLOB 'LinkedIn · Page post · *' OR
     (a.title GLOB '* · Promotion · *' AND substr(a.title,1,instr(a.title,' · Promotion · ')-1) IN ('LinkedIn','Reddit','X','YouTube'))
     THEN 1 ELSE 0 END AS promotion,
   CASE WHEN a.title GLOB 'Stack Overflow · #* · No answers · *'
      AND length(substr(a.title, length('Stack Overflow · #')+1, instr(a.title,' · No answers · ')-length('Stack Overflow · #')-1)) BETWEEN 1 AND 35
      AND substr(a.title, length('Stack Overflow · #')+1, instr(a.title,' · No answers · ')-length('Stack Overflow · #')-1) NOT GLOB '*[^a-z0-9.+#-]*'
      AND (? = 1 OR (a.url GLOB 'https://stackoverflow.com/questions/[1-9]*'
        AND length(substr(a.url,length('https://stackoverflow.com/questions/')+1)) BETWEEN 1 AND 16
        AND substr(a.url,length('https://stackoverflow.com/questions/')+1) NOT GLOB '*[^0-9]*'))
      THEN 1 ELSE 0 END AS unanswered
 FROM projects p CROSS JOIN annotations a
 WHERE a.id >= p.prefix || ':' AND a.id < p.prefix || ';'
   AND a.kind='note' AND a.date BETWEEN ? AND ?
   AND instr(a.title,?)=1
   AND EXISTS(SELECT 1 FROM intervals b
      WHERE b.project_index=p.project_index AND b.resource_id=a.resource_id
        AND a.date BETWEEN b.first_day AND b.last_day)
), selected AS (
 SELECT * FROM scoped WHERE CASE ?
   WHEN 'unanswered' THEN unanswered=1
   WHEN 'promotions' THEN promotion=1
   WHEN 'exclude-promotions' THEN promotion=0
   ELSE 1 END
), totals AS (
 SELECT count(*) AS total, count(DISTINCT project_index) AS projects,
   coalesce(sum(unanswered),0) AS unanswered_count,coalesce(sum(promotion),0) AS promotions FROM scoped
), page AS (
 SELECT * FROM selected ORDER BY date DESC,id LIMIT ? OFFSET ?
)
SELECT totals.*,page.project_index,page.unanswered,page.promotion,a.id,a.resource_id,a.title,a.url,a.date
 FROM totals LEFT JOIN page ON 1 LEFT JOIN annotations a ON a.rowid=page.rid
 ORDER BY page.date DESC,page.id`;

export async function discussionInbox(
  config: Config,
  driver: SqlDriver,
  window: DateRange,
  selection: ReturnType<typeof inboxSelection>,
  now: Date,
) {
  const projects = config.projects.map(({ id, label }) => ({ id, label }));
  const bindings = config.projects
    .map(({ id, resources }) => ({
      id,
      bindings: resources.map((b) => [
        b.resource,
        b.effectiveFrom ?? window.from,
        b.effectiveTo ?? window.to,
      ]),
    }))
    .filter((p) => !selection.project || p.id === selection.project);
  if (!bindings.length) throw new RiscontroError('NOT_FOUND', 'Discussion project was not found.');
  const offset = (selection.page - 1) * pageSize;
  const rows = await driver.all({
    sql: inboxSQL,
    params: [
      JSON.stringify(bindings),
      config.demo ? 1 : 0,
      window.from,
      window.to,
      selection.source ? networks.get(selection.source)! + ' · ' : '',
      selection.filter ?? '',
      pageSize,
      offset,
    ],
  });
  const first = rows[0]!;
  const tracked = Number(first.total),
    promotions = Number(first.promotions),
    unanswered = Number(first.unanswered_count);
  const matching =
    selection.filter === 'promotions'
      ? promotions
      : selection.filter === 'exclude-promotions'
        ? tracked - promotions
        : selection.filter === 'unanswered'
          ? unanswered
          : tracked;
  return {
    schemaVersion: 1,
    demo: config.demo,
    generatedAt: now.toISOString(),
    window,
    selection,
    matching,
    pageSize,
    projects,
    sources: Object.fromEntries(networks),
    totals: {
      tracked,
      projects: Number(first.projects),
      unanswered,
      promotions,
    },
    items: rows
      .filter((r) => r.id !== null)
      .map((r) => {
        const post = {
          id: String(r.id),
          projectId: bindings[Number(r.project_index)]!.id,
          resourceId: String(r.resource_id),
          date: String(r.date),
          title: String(r.title),
          url: !config.demo && typeof r.url === 'string' ? r.url : undefined,
          needsAnswer: r.unanswered === 1,
          promotion: r.promotion === 1,
        };
        return { ...post, recheck: post.url ? reviewBaseline(post, now) : undefined };
      }),
  };
}
