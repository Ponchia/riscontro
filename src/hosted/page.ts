import { randomBytes } from 'node:crypto';
import * as z from 'zod/mini';
import { contentReport, type ReportedPost } from '../content/report.js';
import { isKeyed } from '../content/keyed.js';
import { isPlatform, plainTitle, publicLink } from '../content/platforms.js';
import { RiscontroError } from '../errors.js';
import { mailbox, type Accounts } from './accounts.js';

/**
 * An optional page with the results an owner chose to show, for example to a
 * client or sponsor. Off until the owner publishes it. The address cannot be
 * guessed, and turning the page off retires the address for good.
 */
const settings = z.strictObject({
  name: z.string().check(z.maxLength(80)),
  intro: z.string().check(z.maxLength(280)),
  link: z.string().check(z.maxLength(300)),
  days: z.union([z.literal(90), z.literal(365)]),
  platforms: z.array(z.string().check(z.maxLength(20))).check(z.maxLength(40)),
  followers: z.boolean(),
  best: z.boolean(),
  live: z.boolean(),
});
export type PageSettings = Omit<z.infer<typeof settings>, 'live'>;
const freshFor = 60_000;
const kept = 200;
const cache = new Map<string, { until: number; html: string }>();

const row = (users: Accounts, id: string) => {
  const found = users.db.prepare('SELECT token,data FROM pages WHERE workspace=?').get(id);
  return found
    ? {
        token: found.token === null ? null : String(found.token),
        settings: JSON.parse(String(found.data)) as PageSettings,
      }
    : undefined;
};
/** For the owner's own archive. The address is left out, because it grants access. */
export const savedPage = (users: Accounts, id: string) => row(users, id)?.settings;
const address = (token: string | null | undefined) => (token ? '/p/' + token : null);

export function pageDraft(users: Accounts, id: string, now: Date) {
  const saved = row(users, id);
  const { platforms } = contentReport(users.db, id, now, 365);
  return {
    path: address(saved?.token),
    settings: saved?.settings ?? {
      name: '',
      intro: '',
      link: '',
      days: 365,
      // Anybody can already see these. Private numbers wait for the owner's own tick.
      platforms: platforms.map((p) => p.platform).filter(isPlatform),
      followers: true,
      best: true,
    },
    choices: platforms.map(({ platform, label, posts }) => ({
      id: platform,
      label,
      posts,
      open: isPlatform(platform),
    })),
    saved: !!saved,
  };
}
export function savePage(users: Accounts, id: string, input: unknown) {
  const parsed = settings.safeParse(input);
  if (!parsed.success) throw new RiscontroError('CONFIG', 'Check the page details and try again.');
  const { live, ...draft } = parsed.data;
  draft.name = plainTitle(draft.name, '');
  draft.intro = draft.intro.replace(/\s+/g, ' ').trim();
  draft.link = draft.link.trim();
  if (!draft.name) throw new RiscontroError('CONFIG', 'Add the name to show on the page.');
  if (draft.link && !contact(draft.link))
    throw new RiscontroError('CONFIG', 'Use an https link or an email address for contact.');
  if (live && !draft.platforms.length)
    throw new RiscontroError('CONFIG', 'Choose at least one platform to show.');
  const before = row(users, id)?.token;
  const token = live ? (before ?? randomBytes(16).toString('base64url')) : null;
  users.db
    .prepare(
      'INSERT INTO pages VALUES(?,?,?) ON CONFLICT(workspace) DO UPDATE SET token=excluded.token,data=excluded.data',
    )
    .run(id, token, JSON.stringify(draft));
  if (before) cache.delete(before);
  return { path: address(token) };
}
/** Undefined for an unknown, retired or inactive page. All three look the same outside. */
export function publicPage(users: Accounts, token: string, now: Date) {
  const id = users.db.prepare('SELECT workspace FROM pages WHERE token=?').get(token)?.workspace;
  if (typeof id !== 'string' || !users.active(id)) return;
  const known = cache.get(token);
  if (known && known.until > +now) return known.html;
  const html = render(users, id, row(users, id)!.settings, now);
  if (cache.size >= kept) cache.delete(cache.keys().next().value!);
  cache.set(token, { until: +now + freshFor, html });
  return html;
}
export function pagePreview(users: Accounts, id: string, now: Date) {
  const saved = row(users, id);
  return saved && render(users, id, saved.settings, now, true);
}

const contact = (value: string) =>
  mailbox(value.toLowerCase()) ? 'mailto:' + value : publicLink(value);
const symbols: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const esc = (value: string) => value.replace(/[&<>"']/g, (c) => symbols[c]!);
const amount = (value: number) => Math.round(value).toLocaleString('en-US');
const date = (value: string | Date) =>
  new Date(value).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

function render(users: Accounts, id: string, page: PageSettings, now: Date, preview = false) {
  const report = contentReport(users.db, id, now, page.days);
  const chosen = new Set(page.platforms);
  const shown = report.platforms.filter((p) => chosen.has(p.platform));
  const posts = report.posts.filter((p) => chosen.has(p.platform));
  const typed = new Set(posts.filter((p) => p.own).map((p) => p.platform));
  const name = esc(page.name);
  const origin = (platform: string, label: string) =>
    typed.has(platform)
      ? isPlatform(platform) || isKeyed(platform)
        ? 'Partly entered by ' + name
        : 'Entered by ' + name
      : 'Read from ' + esc(label);
  const people = page.followers
    ? report.accounts.filter((a) => a.audience && chosen.has(a.platform))
    : [];
  const best = page.best
    ? posts
        .filter((p) => p.multiple !== null && p.multiple >= 1.2)
        .sort((a, b) => b.multiple! - a.multiple! || a.id.localeCompare(b.id))
        .slice(0, 6)
    : [];
  const figures = (post: ReportedPost) => {
    const metric = report.platforms.find((p) => p.platform === post.platform)?.metric;
    const value = metric ? post.counts[metric] : undefined;
    return value === undefined ? '' : ' · ' + amount(value) + ' ' + metric;
  };
  const link = page.link ? contact(page.link) : undefined;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${name} · Results</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/page.css">
</head>
<body>
${preview ? '<p class="preview">Preview. Only you can see this. <a href="/account#content">Back to your workspace</a></p>' : ''}
<main>
<header>
<h1>${name}</h1>
${page.intro ? `<p class="intro">${esc(page.intro)}</p>` : ''}
${link ? `<p><a class="contact" href="${esc(link)}" rel="noopener noreferrer nofollow">Get in touch</a></p>` : ''}
</header>
${
  people.length
    ? `<section><h2>Audience</h2><ul class="tiles">${people
        .map(
          (a) =>
            `<li><b>${amount(a.audience!.value)}</b><span>${esc(a.label)}</span><small>${date(a.audience!.day)}</small></li>`,
        )
        .join('')}</ul></section>`
    : ''
}
${
  shown.length
    ? `<section><h2>A typical post</h2><ul class="rows">${shown
        .map(
          (p) =>
            `<li><span>${esc(p.label)}<small>${amount(p.posts)} ${p.posts === 1 ? 'post' : 'posts'} · ${origin(p.platform, p.label)}</small></span><b>${
              !p.metric
                ? '<small>no public counts</small>'
                : p.usual === null
                  ? '<small>too few posts yet</small>'
                  : amount(p.usual) + ' <small>' + p.metric + '</small>'
            }</b></li>`,
        )
        .join('')}</ul><p class="note">The middle result of posts from the last ${
        page.days === 365 ? '12 months' : '90 days'
      } that are at least a week old. Half did better, half did worse.</p></section>`
    : '<p class="note">There is nothing to show yet.</p>'
}
${
  best.length
    ? `<section><h2>What did best</h2><ul class="rows">${best
        .map((p) => {
          const title = esc(p.title);
          return `<li><span>${
            p.url
              ? `<a href="${esc(p.url)}" rel="noopener noreferrer nofollow">${title}</a>`
              : title
          }<small>${esc(p.label)} · ${date(p.published)}${figures(p)}</small></span><b>${p.multiple}×</b></li>`;
        })
        .join(
          '',
        )}</ul><p class="note">2× is twice the typical result on the same platform.</p></section>`
    : ''
}
<footer>Updated ${date(now)}. Made with <a href="https://docs.zeno.observer/riscontro/" rel="noopener">Riscontro</a>.</footer>
</main>
</body>
</html>
`;
}
