import { adviceResult, doneSince, weeklyAdvice } from '../content/advice.js';
import {
  followUps,
  ledByPost,
  linkPosts,
  linkReport,
  type FollowUp,
  type LinkedPost,
  type LinkReport,
} from '../content/links.js';
import { contentReport, type ContentReport, type Suggestion } from '../content/report.js';
import { goalSources } from './outcomes.js';
import { addDays, dateInZone } from '../time.js';
import { hasWeeks, type Accounts, type Owner } from './accounts.js';

/** One result can be luck. Two through the same link are worth a second post. */
const minimumThrough = 2;
export function linkSuggestion(
  links: { tag: string; label: string; where: string; count: number | null; kept?: boolean }[],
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
      ' in the last 90 days, more than any other link. Make a new link for the next post' +
      (top.kept ? ' too.' : ', so you can compare them.'),
  };
}
/** After "Done", the new post needs its own link to the same offer. */
function nextLink(
  users: Accounts,
  owner: Owner,
  links: LinkReport['links'],
  follows: FollowUp[],
  carried: ReadonlyMap<string, LinkedPost[]>,
  now: Date,
) {
  for (const { key, day } of doneSince(users.db, owner.id, addDays(dateInZone(now), -28))) {
    const at = key.indexOf(':'),
      kind = key.slice(0, at),
      name = key.slice(at + 1);
    const aboutPost = ['follow', 'pace', 'again'].includes(kind);
    const first = links.find((link) =>
      kind === 'link'
        ? link.tag === name
        : aboutPost && carried.get(link.tag)?.some(({ id }) => id === name),
    );
    if (first?.kept) return undefined;
    if (first)
      return follows.some((next) => next.first.tag === first.tag && next.created >= day)
        ? undefined
        : { after: first.tag, label: first.label, platform: first.platform };
  }
  return undefined;
}
/** Home, Content and the weekly email all show this one, whatever period is on screen. */
export function ownerAdvice(users: Accounts, owner: Owner, now: Date, shown?: ContentReport) {
  const report = shown ?? contentReport(users.db, owner.id, now, 90, true);
  const { from, to } = report.window;
  const counted = owner.goal && hasWeeks(owner);
  const sources = goalSources(owner.goal);
  const { links } = counted
    ? linkReport(users.db, owner.id, from, to, sources)
    : { links: [] as LinkReport['links'] };
  const carried = counted ? linkPosts(users.db, owner.id) : new Map<string, LinkedPost[]>();
  const led = counted ? linkSuggestion(links, owner.goal!) : undefined;
  const follows = counted ? followUps(users.db, owner.id, sources) : [];
  // Results count for more than views, except for what cannot wait.
  const first = report.suggestions.filter((entry) => entry.urgent);
  const suggestions = led
    ? [...first, led, ...report.suggestions.filter((entry) => !entry.urgent)]
    : report.suggestions;
  return {
    report,
    advice: weeklyAdvice(users.db, owner.id, { suggestions }, now),
    result: adviceResult(users.db, owner.id, report, now),
    followUps: follows,
    /** A finished comparison stays for eight weeks. */
    followUp: follows.find(({ created }) => created >= addDays(dateInZone(now), -56)),
    next: nextLink(users, owner, links, follows, carried, now),
    /** What came through the link in each post, for the same period. */
    led: ledByPost(links, carried),
  };
}
