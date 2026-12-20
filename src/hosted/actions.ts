import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { addDays, dateInZone } from '../time.js';
import { RiscontroError } from '../errors.js';
import type { Checkin } from './history.js';

type Measure = 'clicks' | 'impressions' | 'listing' | 'page' | 'outcomes' | 'searchPage';
export interface Step {
  title: string;
  detail: string;
  instruction: string;
  measure: Measure;
  label: string;
  before: number;
  path?: string;
}
export type Change = Step & { id: string; started: string; baseline: string; review: string };
type Page = { path: string; earlier: number; latest: number };
const percent = (value: number, total: number) => ((100 * value) / total).toFixed(1) + '%';

export function suggestions(
  weeks: Checkin[],
  goal: string,
  target: number | null,
  page?: Page,
  searchPages: Page[] = [],
) {
  const [latest, prior] = weeks;
  if (!latest || !prior) return [];
  const steps: Step[] = [];
  for (const entry of searchPages.slice(0, 3))
    steps.push({
      title: 'Review a search result losing clicks',
      detail:
        'Clicks on this page fell from ' +
        entry.earlier +
        ' to ' +
        entry.latest +
        ' as its click rate declined.',
      instruction:
        'Review the page title and description. Make the service and its audience clear, then check clicks on this page.',
      path: entry.path,
      measure: 'searchPage',
      label: 'Search clicks on this page',
      before: entry.latest,
    });
  const [views, clicks, listing] = latest.discovery ?? [];
  const [oldViews, oldClicks, oldListing] = prior.discovery ?? [];
  if (page)
    steps.push({
      title: 'Check the links to a declining page',
      detail:
        'Pageviews fell from ' +
        page.earlier +
        ' to ' +
        page.latest +
        ' across two complete weeks.',
      instruction:
        'Open the page from your main menu on a phone. Fix any broken link and make the link text describe the service.',
      path: page.path,
      measure: 'page',
      label: 'Pageviews',
      before: page.latest,
    });
  if (views != null && oldViews != null && oldViews - views >= 50 && views * 4 <= oldViews * 3) {
    steps.push({
      title: 'Find the page that lost search visibility',
      detail: 'Search impressions fell from ' + oldViews + ' to ' + views + '.',
      instruction:
        'Compare the same weeks in your search report. Open the page with the biggest loss and check that it is still indexed and linked from the site.',
      measure: 'impressions',
      label: 'Search impressions',
      before: views,
    });
  } else if (views != null && views >= 100 && clicks != null && clicks <= views) {
    const comparable =
      oldViews != null && oldViews >= 100 && oldClicks != null && oldClicks <= oldViews;
    if (
      (comparable && oldClicks - clicks >= 5 && clicks / views <= 0.75 * (oldClicks / oldViews)) ||
      clicks === 0
    ) {
      steps.push({
        title: 'Review how your pages appear in search',
        detail: comparable
          ? 'Search click rate went from ' +
            percent(oldClicks, oldViews) +
            ' to ' +
            percent(clicks, views) +
            ' (' +
            clicks +
            ' clicks from ' +
            views +
            ' impressions last week).'
          : 'You recorded ' + views + ' search impressions and no clicks.',
        instruction:
          'Check the search result for a page with many impressions. Make the title specific about the service and who it helps. Keep the page heading consistent with it.',
        measure: 'clicks',
        label: 'Search clicks',
        before: clicks,
      });
    }
  }
  if (
    listing != null &&
    oldListing != null &&
    oldListing >= 5 &&
    oldListing - listing >= 3 &&
    listing <= 0.7 * oldListing
  ) {
    steps.push({
      title: 'Check your local listing',
      detail:
        'Website clicks from your business listing fell from ' +
        oldListing +
        ' to ' +
        listing +
        '.',
      instruction:
        'Open your public listing on a phone. Check the website link, opening hours and directions. Correct anything outdated and use the most relevant landing page.',
      measure: 'listing',
      label: 'Listing clicks',
      before: listing,
    });
  }
  const a = latest.outcomes,
    b = prior.outcomes;
  if (a !== null && latest.visits !== null && latest.visits > 0) {
    const stalled = prior.visits !== null && b !== null && latest.visits > prior.visits && a <= b;
    if (stalled || a === 0 || (target !== null && a < target)) {
      steps.push({
        title: 'Try the next step as a customer',
        detail: stalled
          ? 'Visits rose from ' +
            prior.visits +
            ' to ' +
            latest.visits +
            ' while ' +
            goal +
            ' ' +
            (a === b ? 'stayed at ' + a : 'fell from ' + b + ' to ' + a) +
            '.'
          : target !== null && a < target
            ? 'You recorded ' + a + ' ' + goal + ' against a target of ' + target + '.'
            : 'You recorded ' + latest.visits + ' visits and no ' + goal + '.',
        instruction:
          'Try the main contact or purchase button on a phone. Check it opens the right destination and remove one unnecessary step.',
        measure: 'outcomes',
        label: goal[0]!.toUpperCase() + goal.slice(1),
        before: a,
      });
    }
  }
  return steps.map((step) => ({
    ...step,
    key: createHash('sha256')
      .update(JSON.stringify([latest.from, step]))
      .digest('hex'),
  }));
}

export function readChange(db?: DatabaseSync): Change | undefined {
  if (!db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='growth_action'").get())
    return;
  const record = db.prepare('SELECT data FROM growth_action WHERE id=1').get();
  return record ? JSON.parse(String(record.data)) : undefined;
}
export interface SavedResult {
  id: string;
  title: string;
  path?: string;
  label: string;
  baseline: string;
  review: string;
  before: number;
  after: number;
  started: string;
}

export function readResults(db?: DatabaseSync): SavedResult[] {
  if (
    !db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='growth_results'").get()
  )
    return [];
  return db
    .prepare('SELECT data FROM growth_results ORDER BY rowid DESC LIMIT 12')
    .all()
    .map((row) => JSON.parse(String(row.data)));
}

/** Freeze exactly the result the owner saw. An edited follow-up needs a new review. */
export function finishReview(db: DatabaseSync, change: Change, value: number) {
  changeChoice(db, { clear: change.id });
  const { id, title, path, label, baseline, review, before, started } = change;
  const result: SavedResult = {
    id,
    title,
    path,
    label,
    baseline,
    review,
    before,
    started,
    after: value,
  };
  db.exec(
    'CREATE TABLE IF NOT EXISTS growth_results(id TEXT PRIMARY KEY,data TEXT NOT NULL) STRICT',
  );
  db.prepare('INSERT INTO growth_results VALUES(?,?)').run(id, JSON.stringify(result));
  db.exec(
    'DELETE FROM growth_results WHERE rowid NOT IN (SELECT rowid FROM growth_results ORDER BY rowid DESC LIMIT 12)',
  );
}

export function changeChoice(
  db: DatabaseSync,
  choice: { track: Step; baseline: string; now: Date } | { clear: string },
) {
  const active = readChange(db);
  if ('clear' in choice) {
    if (!active || active.id !== choice.clear)
      throw new RiscontroError('CONFLICT', 'Change already closed.');
    db.prepare('DELETE FROM growth_action WHERE id=1').run();
    return;
  }
  if (active) throw new RiscontroError('CONFLICT', 'Finish the active change first.');
  const { track, baseline, now } = choice;
  // The partial week containing the change is deliberately excluded.
  const stored: Change = {
    ...track,
    id: randomUUID(),
    started: dateInZone(now),
    baseline,
    review: addDays(baseline, 14),
  };
  db.exec(
    'CREATE TABLE IF NOT EXISTS growth_action(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL) STRICT',
  );
  db.prepare('INSERT INTO growth_action VALUES(1,?)').run(JSON.stringify(stored));
}

export function evaluateChange(change: Change, weeks: Checkin[], pageTotal?: number) {
  const window = { from: change.review, to: addDays(change.review, 6) };
  const base = { ...change, window, available: addDays(change.review, 7) };
  const latest = weeks[0]!.from;
  if (latest < change.review) return { ...base, status: 'waiting' as const, value: null };
  const week = weeks.find((w) => w.from === change.review);
  if (!week) return { ...base, status: 'expired' as const, value: null };
  const value = {
    page: pageTotal,
    searchPage: pageTotal,
    impressions: week.discovery?.[0],
    clicks: week.discovery?.[1],
    listing: week.discovery?.[2],
    outcomes: week.outcomes,
  }[change.measure];
  return value == null
    ? { ...base, status: 'missing' as const, value: null }
    : { ...base, status: 'ready' as const, value };
}

export function followupText(result: ReturnType<typeof evaluateChange>) {
  if (result.status === 'waiting')
    return 'Check back on ' + result.available + ' after the first full week since the change.';
  if (result.status === 'expired') return 'The review week is outside the 52-week history.';
  if (result.status === 'missing')
    return (
      'The week starting ' +
      result.review +
      ' needs a complete reading for ' +
      result.label.toLowerCase() +
      '.'
    );
  const trend =
    result.value === result.before
      ? 'held steady at ' + result.before
      : 'went from ' + result.before + ' to ' + result.value;
  return result.label + ' ' + trend + '. Other changes may also have affected the result.';
}
