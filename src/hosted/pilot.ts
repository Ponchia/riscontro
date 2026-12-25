import { join } from 'node:path';
import { realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { budgetDatabase } from '../collection-budget.js';
import { invariant } from '../errors.js';
import { checkPath } from '../installation.js';
import { addDays, dateInZone } from '../time.js';
import type { Accounts } from './accounts.js';
import { history, lastWeek } from './history.js';

/**
 * Whether people in a pilot come back. Recorded only while the operator sets
 * `pilot` in services.json, and the workspace says so. One row a day for each
 * account and way in. No address, device, page or time of day.
 */
export type Way = 'workspace' | 'email';
const keptDays = 180;
export function recordVisit(users: Accounts, workspace: string, way: Way, now: Date) {
  if (!users.services.pilot) return;
  const today = dateInZone(now);
  const { changes } = users.db
    .prepare('INSERT OR IGNORE INTO visits VALUES(?,?,?)')
    .run(users.primary(workspace), today, way);
  if (changes) users.db.prepare('DELETE FROM visits WHERE day<?').run(addDays(today, -keptDays));
}

export interface PilotRow {
  /** Enough of the workspace ID to tell people apart. Never an address or a name. */
  id: string;
  goal: string | null;
  start: string;
  /** One entry for each week since the first visit: opened the workspace, only the email, or neither. */
  weeks: ('workspace' | 'email' | null)[];
  /** Came back in at least three of the four weeks after the first. Null before they have passed. */
  returned: boolean | null;
  entered: number;
  connected: number;
  posts: number;
  links: number;
  results: number;
  answered: number;
  weekly: boolean;
}
const monday = (date: string) => addDays(date, -((new Date(date + 'T00:00Z').getUTCDay() + 6) % 7));
const needed = 3,
  watched = 4;

export async function pilotReport(root: string, db: DatabaseSync, now: Date): Promise<PilotRow[]> {
  const today = dateInZone(now),
    current = monday(today);
  const visits = db.prepare('SELECT day,way FROM visits WHERE owner=? ORDER BY day');
  const one = (sql: string, ...values: string[]) => Number(db.prepare(sql).get(...values)?.n ?? 0);
  const rows: PilotRow[] = [];
  // Several workspaces of one account count as one person. Their first creator workspace is shown.
  const people = db
    .prepare(
      `SELECT COALESCE(m.parent,o.id) AS person,o.id,o.goal,o.weekly FROM owners o
       LEFT JOIN members m ON m.child=o.id WHERE o.kind='creator' ORDER BY person,o.id<>person,o.id`,
    )
    .all() as { person: string; id: string; goal: string | null; weekly: number }[];
  const seen = new Set<string>();
  for (const { person, id, goal, weekly } of people) {
    const days = visits.all(person) as { day: string; way: Way }[];
    if (seen.has(person) || !days.length) continue;
    seen.add(person);
    const start = monday(days[0]!.day);
    const weeks: PilotRow['weeks'] = [];
    for (let week = start; week <= current; week = addDays(week, 7)) {
      const inside = days.filter(({ day }) => day >= week && day <= addDays(week, 6));
      weeks.push(
        inside.some(({ way }) => way === 'workspace')
          ? 'workspace'
          : inside.length
            ? 'email'
            : null,
      );
    }
    const after = weeks.slice(1, 1 + watched);
    const back = after.filter(Boolean).length;
    // The week we are in is not over, so it can only confirm a return.
    const over = weeks.length - 1 > watched;
    rows.push({
      id: person.slice(0, 8),
      goal,
      start,
      weeks,
      returned: back >= needed ? true : over ? false : null,
      entered: (await history(join(root, id), lastWeek(now).from)).weeks.filter(
        (week) => week.outcomes !== null && week.from >= addDays(start, -7),
      ).length,
      connected:
        one('SELECT count(*) AS n FROM content_accounts WHERE workspace=?', id) +
        one(
          "SELECT count(*) AS n FROM jobs WHERE workspace=? AND enabled=1 AND source<>'fill'",
          id,
        ),
      posts: one('SELECT count(*) AS n FROM content_items WHERE workspace=?', id),
      links: one('SELECT count(*) AS n FROM content_links WHERE workspace=?', id),
      results: one(
        "SELECT SUM(count) AS n FROM content_results WHERE workspace=? AND source<>'heard' AND tag<>''",
        id,
      ),
      answered: one(
        "SELECT count(*) AS n FROM content_advice WHERE workspace=? AND state<>'shown'",
        id,
      ),
      weekly: !!weekly,
    });
  }
  return rows.sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}
export function formatPilot(rows: PilotRow[]) {
  if (!rows.length) return 'No expert or creator has opened a workspace since the pilot started.';
  const mark = { workspace: '●', email: '○' };
  const decided = rows.filter((row) => row.returned !== null);
  return [
    'Weeks since the first visit · ● opened the workspace · ○ only the weekly email · – neither',
    '',
    ...rows.flatMap((row) => [
      row.id +
        '  ' +
        row.weeks.map((way) => (way ? mark[way] : '–')).join('') +
        '  ' +
        (row.returned === null ? 'too early' : row.returned ? 'came back' : 'did not come back'),
      '          ' +
        [
          row.entered + ' weeks of ' + row.goal + ' entered',
          row.connected + ' connected',
          row.posts + ' posts',
          row.links + ' links with ' + row.results + ' results',
          row.answered + ' suggestions answered',
          'weekly email ' + (row.weekly ? 'on' : 'off'),
        ].join(' · '),
    ]),
    '',
    decided.filter((row) => row.returned).length +
      ' of ' +
      decided.length +
      ' came back in at least ' +
      needed +
      ' of the ' +
      watched +
      ' weeks after their first.' +
      (decided.length < rows.length
        ? ' ' + (rows.length - decided.length) + ' too early to say.'
        : ''),
  ].join('\n');
}

async function main(directory: string, json: boolean) {
  const root = await realpath(directory);
  invariant(!((await checkPath(root, true)).mode & 0o077), 'Keep the installation private.');
  const db = await budgetDatabase(join(root, '.accounts.db'), false);
  invariant(db, 'Account registry missing.');
  try {
    const rows = await pilotReport(root, db, new Date());
    console.log(json ? JSON.stringify(rows, null, 2) : formatPilot(rows));
  } finally {
    db.close();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , root, flag] = process.argv;
  if (!root || (flag !== undefined && flag !== '--json') || process.argv.length > 4)
    throw Error('Use ROOT [--json]');
  main(root, flag === '--json').catch(() => {
    console.error('Report refused. Check the private installation path.');
    process.exitCode = 1;
  });
}
