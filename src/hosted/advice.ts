import { adviceResult, weeklyAdvice } from '../content/advice.js';
import { linkReport } from '../content/links.js';
import { contentReport, type ContentReport, type Suggestion } from '../content/report.js';
import { goalSources } from './outcomes.js';
import { hasWeeks, type Accounts, type Owner } from './accounts.js';

/** One result can be luck. Two through the same link are worth a second post. */
const minimumThrough = 2;
export function linkSuggestion(
  links: { tag: string; label: string; where: string; count: number | null }[],
  goal: string,
): Suggestion | undefined {
  const top = links[0];
  if (!top?.count || top.count < minimumThrough) return;
  return {
    key: 'link:' + top.tag,
    facts: { count: top.count },
    title: 'Write more like “' + top.label + '”',
    detail:
      'Its link on ' +
      top.where +
      ' brought ' +
      top.count +
      ' ' +
      goal +
      ' in the last 90 days, more than any other link. Make a new link for the next post, so you can compare them.',
  };
}
/** Home, Content and the weekly email all show this one, whatever period is on screen. */
export function ownerAdvice(users: Accounts, owner: Owner, now: Date, shown?: ContentReport) {
  const report = shown ?? contentReport(users.db, owner.id, now, 90, true);
  const { from, to } = report.window;
  const led =
    owner.goal && hasWeeks(owner)
      ? linkSuggestion(
          linkReport(users.db, owner.id, from, to, goalSources(owner.goal)).links,
          owner.goal,
        )
      : undefined;
  // Results count for more than views, except for what cannot wait.
  const first = report.suggestions.filter((entry) => entry.urgent);
  const suggestions = led
    ? [...first, led, ...report.suggestions.filter((entry) => !entry.urgent)]
    : report.suggestions;
  return {
    report,
    advice: weeklyAdvice(users.db, owner.id, { suggestions }, now),
    result: adviceResult(users.db, owner.id, report, now),
  };
}
