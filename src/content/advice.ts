import type { DatabaseSync } from 'node:sqlite';
import * as z from 'zod/mini';
import { RiscontroError } from '../errors.js';
import { addDays, dateInZone } from '../time.js';
import type { ContentReport, Suggestion } from './report.js';

/** One suggestion a week. The owner answers it, and it does not come back soon. */
export function adviceSchema(db: DatabaseSync) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS content_advice(workspace TEXT,key TEXT,title TEXT NOT NULL,state TEXT NOT NULL,day TEXT NOT NULL,PRIMARY KEY(workspace,key)) STRICT',
  );
}
/** A removed post takes its title out of the suggestions as well. */
export function forgetAdvice(db: DatabaseSync, workspace: string) {
  db.prepare(
    `DELETE FROM content_advice WHERE workspace=?1 AND substr(key,1,instr(key,':')-1) IN ('follow','pace','again')
     AND substr(key,instr(key,':')+1) NOT IN (SELECT id FROM content_items WHERE workspace=?1)`,
  ).run(workspace);
}
export const exportAdvice = (db: DatabaseSync, workspace: string) => ({
  advice: db
    .prepare('SELECT key,title,state,day FROM content_advice WHERE workspace=? ORDER BY day,key')
    .all(workspace),
});
/** A suggestion nobody answered may return after this, a refused one later. */
const restDays = { shown: 56, done: 84, skipped: 182 } as const;
type State = keyof typeof restDays;
interface Row {
  key: string;
  title: string;
  state: State;
  day: string;
}
const rows = (db: DatabaseSync, workspace: string) =>
  db
    .prepare('SELECT key,title,state,day FROM content_advice WHERE workspace=? ORDER BY day DESC')
    .all(workspace) as unknown as Row[];
const monday = (date: string) => addDays(date, -((new Date(date + 'T00:00Z').getUTCDay() + 6) % 7));

export interface Advice extends Suggestion {
  /** The owner said this week's suggestion is done. */
  done: boolean;
}
export function weeklyAdvice(
  db: DatabaseSync,
  workspace: string,
  report: Pick<ContentReport, 'suggestions'>,
  now: Date,
): Advice {
  const today = dateInZone(now),
    week = monday(today);
  const known = rows(db, workspace);
  const finished = known.find((row) => row.state === 'done' && row.day >= week);
  const open = report.suggestions.filter(({ key }) => {
    const row = known.find((entry) => entry.key === key);
    return (
      !key ||
      !row ||
      (row.state === 'shown' && row.day >= week) ||
      row.day < addDays(today, -restDays[row.state])
    );
  });
  // A new post that takes off cannot wait for next Monday.
  const urgent = open.find((entry) => entry.urgent);
  if (finished && !urgent)
    return {
      key: finished.key,
      title: 'Done this week: ' + finished.title,
      detail:
        'A new suggestion comes on Monday. Once a later post is a week old, you will see here how it did.',
      done: true,
    };
  const pinned = open.find(({ key }) =>
    known.some((row) => row.key === key && row.state === 'shown' && row.day >= week),
  );
  const resting = report.suggestions.some((entry) => entry.key && !open.includes(entry));
  const chosen =
    urgent ?? pinned ?? open.find((entry) => entry.key) ?? (resting ? undefined : open[0]);
  if (!chosen)
    return {
      key: '',
      title: 'Nothing new to suggest this week',
      detail: 'Keep publishing. The next suggestion comes when your results show something new.',
      done: false,
    };
  if (chosen.key && chosen !== pinned)
    db.prepare(
      `INSERT INTO content_advice VALUES(?,?,?,'shown',?)
       ON CONFLICT(workspace,key) DO UPDATE SET title=excluded.title,state='shown',day=excluded.day
       WHERE day<?`,
    ).run(workspace, chosen.key, chosen.title, today, week);
  return { ...chosen, done: false };
}
export function answerAdvice(db: DatabaseSync, workspace: string, input: unknown, now: Date) {
  const parsed = z
    .strictObject({
      key: z.string().check(z.minLength(1), z.maxLength(200)),
      answer: z.enum(['done', 'skipped']),
    })
    .safeParse(input);
  const changed =
    parsed.success &&
    db
      .prepare(
        "UPDATE content_advice SET state=?,day=? WHERE workspace=? AND key=? AND state='shown'",
      )
      .run(parsed.data.answer, dateInZone(now), workspace, parsed.data.key).changes;
  if (!changed) throw new RiscontroError('CONFIG', 'This suggestion changed. Reload the page.');
}
/** What the owner did lately, newest first. */
export const doneSince = (db: DatabaseSync, workspace: string, day: string) =>
  rows(db, workspace).filter((row) => row.state === 'done' && row.day >= day);
export interface AdviceResult {
  title: string;
  day: string;
  posts: number;
  typical: number;
}
/** How posts did after the owner followed a suggestion. It cannot show why. */
export function adviceResult(
  db: DatabaseSync,
  workspace: string,
  report: Pick<ContentReport, 'posts'>,
  now: Date,
): AdviceResult | undefined {
  const today = dateInZone(now);
  const done = rows(db, workspace).find(
    (row) =>
      row.state === 'done' && row.day <= addDays(today, -7) && row.day >= addDays(today, -56),
  );
  if (!done) return;
  const [kind, ...rest] = done.key.split(':');
  const name = rest.join(':');
  const values = report.posts
    .filter(
      (post) =>
        post.published >= done.day &&
        post.published <= addDays(done.day, 28) &&
        post.multiple !== null &&
        (kind !== 'topic' || post.topic === name) &&
        (kind !== 'format' || post.format === name),
    )
    .map((post) => post.multiple!)
    .sort((a, b) => a - b);
  if (!values.length) return;
  const half = values.length >> 1;
  const typical = values.length % 2 ? values[half]! : (values[half - 1]! + values[half]!) / 2;
  return {
    title: done.title,
    day: done.day,
    posts: values.length,
    typical: Math.round(typical * 10) / 10,
  };
}

/** Upper tail of the normal distribution (Abramowitz and Stegun 7.1.26). */
function tail(z: number) {
  const x = Math.abs(z) / Math.SQRT2,
    t = 1 / (1 + 0.3275911 * x);
  const erfc =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
    Math.exp(-x * x);
  return z >= 0 ? erfc / 2 : 1 - erfc / 2;
}
/**
 * Whether a group of posts really did better than the rest, or could have by
 * luck. A rank test (Mann-Whitney), so one viral post cannot carry a group.
 * `tries` is the number of groups looked at, because the best of many always
 * looks good.
 */
export function clearLead(group: number[], others: number[], tries: number) {
  const n = group.length,
    m = others.length;
  if (!n || !m) return false;
  let wins = 0;
  for (const a of group) for (const b of others) wins += a > b ? 1 : a === b ? 0.5 : 0;
  const spread = Math.sqrt((n * m * (n + m + 1)) / 12);
  return tail((wins - (n * m) / 2 - 0.5) / spread) * tries < 0.05;
}
