import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { answerAdvice } from '../content/advice.js';
import { RiscontroError } from '../errors.js';
import { addDays } from '../time.js';
import type { Accounts, Owner } from './accounts.js';
import { ownerAdvice } from './advice.js';
import { adviceText, noteCopy, weekLabel } from './briefing.js';
import { history, saveOutcome } from './history.js';
import { recordVisit } from './pilot.js';
import { prefs } from './signals.js';

/**
 * The one link in a creator's weekly email. It opens a page for that week
 * without signing in, so it can do very little: save one number for one week
 * and answer one suggestion. It shows nothing the email did not already say,
 * expires, and is replaced by the next email. Only its digest is stored.
 */
const lifetime = 14 * 86400000;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export function weekLink(users: Accounts, id: string, week: string, now: Date) {
  const token = randomBytes(16).toString('base64url');
  users.db
    .prepare('INSERT OR REPLACE INTO week_links VALUES(?,?,?,?)')
    .run(id, hash(token), week, +now + lifetime);
  return '/w/' + token;
}
function find(users: Accounts, token: string, now: Date) {
  const row = users.db
    .prepare(
      'SELECT o.*,l.week FROM week_links l JOIN owners o ON o.id=l.workspace WHERE l.digest=? AND l.expires>?',
    )
    .get(hash(token), +now) as unknown as (Owner & { week: string }) | undefined;
  return row?.kind === 'creator' && row.goal && users.active(row.id) ? row : undefined;
}
/** Undefined for an unknown, replaced or expired link. All look the same outside. */
export async function weekPage(root: string, users: Accounts, token: string, now: Date) {
  const owner = find(users, token, now);
  if (!owner) return;
  const { language } = prefs(users, owner.id);
  const t = noteCopy(language);
  const { weeks } = await history(join(root, owner.id), owner.week);
  const saved = weeks[0]!.outcomes;
  const { advice, report } = ownerAdvice(users, owner, now);
  const goal = t.goal(owner.goal!);
  const answer = (value: string, label: string) =>
    `<button name="answer" value="${value}">${label}</button>`;
  // Every value below is our own text, a number or a key that is escaped.
  return `<!doctype html>
<html lang="${t.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${goal} · Riscontro</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/page.css">
</head>
<body>
<main class="week">
<p>${weekLabel(language, owner.week, addDays(owner.week, 6))}</p>
<h1>${goal}</h1>
${saved === null ? `<p>${t.howMany}</p>` : `<p class="saved" role="status">${t.saved}: <b>${saved}</b></p>`}
<form method="post" class="numbers">
${[0, 1, 2, 3, 4, 5].map((n) => `<button name="count" value="${n}"${n === saved ? ' aria-pressed="true"' : ''}>${n}</button>`).join('')}
</form>
<form method="post" class="other">
<label>${t.other}<input name="count" type="number" min="0" max="1000000" inputmode="numeric" required></label>
<button>${t.save}</button>
</form>
<section>
<h2>${t.suggestion}</h2>
<p>${advice.done ? t.done : adviceText(language, owner.goal!, advice, !report.total)}</p>
${
  advice.key && !advice.done
    ? `<form method="post" class="answers"><input type="hidden" name="key" value="${advice.key.replace(/[^\w:./ -]/gu, (c) => `&#${c.codePointAt(0)};`)}">${answer('done', t.didIt)}${answer('skipped', t.notForMe)}</form>`
    : ''
}
</section>
<footer><a href="/account">${t.open}</a></footer>
</main>
</body>
</html>
`;
}
/** Whether the change was accepted. The page is then opened again. */
export async function weekAnswer(
  root: string,
  users: Accounts,
  token: string,
  form: URLSearchParams,
  now: Date,
) {
  const owner = find(users, token, now);
  if (!owner) return;
  if (!users.spend(owner.id, 'weekLink', +now, 40)) return false;
  const count = form.get('count'),
    key = form.get('key'),
    answer = form.get('answer');
  if (count !== null && /^\d{1,7}$/.test(count) && Number(count) <= 1000000)
    await saveOutcome(join(root, owner.id), owner, owner.week, Number(count), now);
  else if (key && answer)
    try {
      answerAdvice(users.db, owner.id, { key, answer }, now);
    } catch (error) {
      // Answered twice, or replaced since. The page shows what is current.
      if (!(error instanceof RiscontroError)) throw error;
    }
  else return false;
  // Mail programs open links on their own, so only an answer counts as a visit.
  recordVisit(users, owner.id, 'email', now);
  return true;
}
