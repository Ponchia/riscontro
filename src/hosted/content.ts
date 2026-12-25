import * as z from 'zod/mini';
import { hasWeeks, type Accounts, type Owner } from './accounts.js';
import type { Fetcher } from '../http.js';
import { RiscontroError, invariant } from '../errors.js';
import {
  checkAccount,
  contentAccounts,
  contentCsv,
  followAccount,
  followKeyed,
  importPosts,
  removePost,
  setTitle,
  setTopic,
  unfollowAccount,
} from '../content/library.js';
import { contentReport } from '../content/report.js';
import { answerAdvice } from '../content/advice.js';
import { ownerAdvice } from './advice.js';
import {
  addLink,
  chooseLinkPost,
  heardPlaces,
  keepLink,
  ledByPost,
  linkPosts,
  linkReport,
  linkTags,
  linkTarget,
  removeLink,
  saveFileResults,
  saveHeard,
  saveLinkTests,
  testName,
} from '../content/links.js';
import { goalSources, linkSources, outcomes, outcomeSources } from './outcomes.js';
import { dateInZone } from '../time.js';
import {
  choosePlatform,
  isPlatform,
  platformLabel,
  platformOf,
  manualPlatforms,
  platformIds,
  platforms,
  contentTransport,
  json,
  type Platform,
} from '../content/platforms.js';
import { keyStates, postStates, serviceName, testText } from '../integrations.js';
import { isKeyed, keyedAccounts, keyedIds, keyedPlatforms } from '../content/keyed.js';
import { canStore, contentKey, forgetContentKey, storeContentKey, toolsFor } from './vault.js';
import { pageDraft, savePage } from './page.js';
import { prefs } from './signals.js';
import { object, text } from '../validation.js';

const shownPosts = 100;
const perPass = 48;
const together = 8;
const perDay = 20000;
const account = z.strictObject({
  platform: z.string().check(z.maxLength(20)),
  handle: z.string().check(z.maxLength(300)),
  erase: z.optional(z.boolean()),
});
const identifier = z.string().check(z.regex(/^[a-f0-9]{32}$/));
export const contentAction = (action: unknown) =>
  typeof action === 'string' && /^content(?:-|$)/.test(action);

export const platformChoices = platformIds.map((key) => ({
  id: key,
  label: platforms[key].label,
  handle: platforms[key].handle,
  example: platforms[key].example,
  counts: platforms[key].counts,
  ...(postStates[key].level === 'tested' ? {} : { state: testText(postStates[key]) }),
}));

export const keyedChoices = keyedIds.map((id) => {
  const { label, guide, full } = keyedPlatforms[id];
  return { id, label, guide, full, state: testText(keyStates[id]) };
});

function read<T extends z.ZodMiniType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new RiscontroError('CONFIG', 'Check the form and try again.');
  return parsed.data;
}
export async function contentCommand(
  users: Accounts,
  owner: Owner,
  action: string,
  value: unknown,
  now: Date,
  fetcher?: Fetcher,
) {
  const { db } = users,
    id = owner.id;
  switch (action) {
    case 'content': {
      const { days } = read(
        z.strictObject({
          days: z.union([z.literal(30), z.literal(90), z.literal(365), z.literal(3650)]),
        }),
        value,
      );
      const report = contentReport(db, id, now, days, true);
      const { advice, result, followUp, followUps, next } = ownerAdvice(
        users,
        owner,
        now,
        days === 90 ? report : undefined,
      );
      const { suggestions: _, ...rest } = report;
      const results = hasWeeks(owner) ? linked(users, owner, report.window) : undefined;
      const carried = linkPosts(db, id);
      const led = ledByPost(results?.results.links ?? [], carried);
      const credited = (posts: typeof report.posts) =>
        posts.map((post) => ({ ...post, led: led.get(post.id) }));
      return {
        ...rest,
        best: credited(report.best),
        again: credited(report.again),
        suggestion: advice,
        adviceResult: result,
        followUp,
        followUps,
        next,
        posts: credited(report.posts.slice(0, shownPosts)),
        omitted: Math.max(0, report.posts.length - shownPosts),
        available: platformChoices,
        youtubeHandles: !!users.services.youtubeKey,
        keyed: canStore(users) ? keyedChoices : [],
        manual: manualPlatforms,
        ...(results
          ? {
              goal: owner.goal,
              heardPlaces,
              counted: results.counted,
              results: {
                ...results.results,
                links: results.results.links.map((link) => ({
                  ...link,
                  posts: carried.get(link.tag) ?? [],
                })),
              },
              naming: goalSources(owner.goal)
                .filter((source) => Object.hasOwn(linkSources, source))
                .map(serviceName),
            }
          : {}),
      };
    }
    case 'content-advice':
      answerAdvice(db, id, value, now);
      break;
    case 'content-link-post':
      chooseLinkPost(db, id, value);
      break;
    case 'content-link':
      invariant(hasWeeks(owner), 'Choose a result to count first.');
      return addLink(db, id, value, dateInZone(now));
    case 'content-link-keep': {
      invariant(hasWeeks(owner), 'Choose a result to count first.');
      const kept = keepLink(db, id, value, dateInZone(now));
      // It is out there already, so its last weeks can be read now. A failed read keeps its wait.
      const soon = users.spend(id, 'linkKeep', +now, 10);
      const services = connected(users, owner).filter((s) => Object.hasOwn(linkSources, s));
      if (soon)
        for (const source of services)
          db.prepare(
            'UPDATE jobs SET due=MIN(due,?) WHERE workspace=? AND source=? AND issue IS NULL',
          ).run(+now, id, source);
      return { ...kept, soon: soon && services.length > 0 };
    }
    case 'content-link-test':
      return findTest(users, owner, read(z.string().check(z.maxLength(60)), value), now, fetcher);
    case 'content-unlink':
      removeLink(db, id, read(z.string().check(z.maxLength(60)), value));
      break;
    case 'content-names': {
      // The browser looks for these in the owner's file. What else it holds stays there.
      const { read: seen } = linkReport(db, id, '0000', '9999', goalSources(owner.goal));
      return {
        names: [...linkTags(db, id)],
        services: Object.keys(seen).map((source) => serviceName(source)),
      };
    }
    case 'content-names-save':
      invariant(hasWeeks(owner), 'Choose a result to count first.');
      if (!users.spend(id, 'contentImport', +now, 60))
        throw new RiscontroError('CONFIG', 'Import limit reached for today.');
      saveFileResults(db, id, value, dateInZone(now));
      break;
    case 'content-heard':
      invariant(hasWeeks(owner), 'Choose a result to count first.');
      saveHeard(db, id, value, dateInZone(now));
      break;
    case 'content-follow': {
      const { platform: chosen, handle } = read(account, value);
      if (prefs(users, id).stop)
        throw new RiscontroError('CONFIG', 'Allow connections in Settings first.');
      const platform = choosePlatform(chosen, handle);
      const saved = followAccount(
        db,
        id,
        platform,
        platform === 'youtube' ? await channelId(users, id, handle, now, fetcher) : handle,
        now,
      );
      return {
        label: platformLabel(platform),
        checked: await check(users, owner, saved, now, fetcher),
      };
    }
    case 'content-key': {
      const v = read(
        z.strictObject({
          platform: z.string().check(z.maxLength(20)),
          key: z.string().check(z.maxLength(2000)),
        }),
        value,
      );
      if (!isKeyed(v.platform)) throw new RiscontroError('CONFIG', 'Choose a supported service.');
      if (prefs(users, id).stop)
        throw new RiscontroError('CONFIG', 'Allow connections in Settings first.');
      if (!canStore(users))
        throw new RiscontroError('CONFIG', 'Your operator has not enabled private key storage.');
      if (!users.spend(id, 'ownKey', +now, 12))
        throw new RiscontroError('CONFIG', 'Too many attempts today. Try again tomorrow.');
      const key = v.key.trim();
      let found;
      try {
        found = await keyedAccounts(v.platform, key, fetcher);
      } catch (error) {
        throw new RiscontroError(
          'CONFIG',
          (error instanceof RiscontroError ? error.message : 'We could not read this service.') +
            ' Nothing was saved.',
        );
      }
      invariant(users.active(id), 'Sign in again.');
      const results = [];
      for (const entry of found) {
        const saved = followKeyed(db, id, v.platform, entry, now);
        storeContentKey(users, id, saved.platform, saved.handle, key);
        const checked = await check(users, owner, saved, now, fetcher);
        results.push({ name: entry.name, checked });
      }
      return { accounts: results };
    }
    case 'content-page':
      return pageDraft(users, id, now);
    case 'content-page-save':
      return savePage(users, id, value);
    case 'content-file':
      return { csv: contentCsv(db, id) };
    case 'content-check': {
      if (prefs(users, id).stop)
        throw new RiscontroError('CONFIG', 'Allow connections in Settings first.');
      const { platform, handle } = read(account, value);
      const saved = contentAccounts(db, id).find(
        (row) => row.platform === platform && row.handle === handle,
      );
      if (!saved) throw new RiscontroError('NOT_FOUND', 'You no longer follow this account.');
      const checked = await check(users, owner, saved, now, fetcher);
      if (!checked)
        throw new RiscontroError(
          'CONFIG',
          'Checked often enough today. We’ll check again tomorrow.',
        );
      return { checked };
    }
    case 'content-unfollow': {
      const { platform, handle, erase } = read(account, value);
      unfollowAccount(db, id, platform, handle, erase);
      forgetContentKey(users, id, platform, handle);
      break;
    }
    case 'content-import':
      if (!users.spend(id, 'contentImport', +now, 60))
        throw new RiscontroError('CONFIG', 'Import limit reached for today.');
      return importPosts(db, id, value, now);
    case 'content-topic': {
      const v = read(
        z.strictObject({
          id: identifier,
          topic: z.string().check(z.maxLength(60)),
          title: z.optional(z.string().check(z.maxLength(400))),
        }),
        value,
      );
      if (v.title !== undefined) setTitle(db, id, v.id, v.title);
      setTopic(db, id, v.id, v.topic);
      break;
    }
    case 'content-remove':
      removePost(db, id, read(identifier, value));
      break;
    default:
      invariant(false, 'Unknown action.');
  }
  return { saved: true };
}
/** Connected services that count this owner's goal. */
const connected = (users: Accounts, owner: Owner) => {
  const active = new Set(
    users.db
      .prepare('SELECT source FROM jobs WHERE workspace=? AND enabled=1')
      .all(owner.id)
      .map((row) => String(row.source)),
  );
  return goalSources(owner.goal).filter((source) => active.has(source));
};
/** Asks each connected service whether the owner's own test came back with its name. */
async function findTest(users: Accounts, owner: Owner, tag: string, now: Date, fetcher?: Fetcher) {
  const { db } = users,
    id = owner.id;
  const target = linkTarget(db, id, tag);
  if (!target) throw new RiscontroError('NOT_FOUND', 'This link was deleted.');
  if (prefs(users, id).stop)
    throw new RiscontroError('CONFIG', 'Allow connections in Settings first.');
  const services = connected(users, owner).filter((source) => Object.hasOwn(linkSources, source));
  if (!services.length)
    throw new RiscontroError('CONFIG', 'Connect the service behind this link under Sources first.');
  if (!users.spend(id, 'linkTest', +now, 24))
    throw new RiscontroError('CONFIG', 'Too many checks today. The daily update looks again.');
  const tools = toolsFor(users, owner),
    tags = linkTags(db, id);
  const looked = [];
  for (const source of services) {
    const label = serviceName(source);
    try {
      const { tests, rows } = await outcomes(source, tools, now, fetcher, tags, true);
      invariant(users.active(id), 'Sign in again.');
      saveLinkTests(db, id, source, tests);
      if (tests.has(testName(target))) return { found: label, looked: [] };
      const arrived = rows.reduce((sum, row) => sum + row.count, 0);
      looked.push({ label, arrived, setup: linkSources[source] });
    } catch (error) {
      if (!users.active(id)) throw error;
      looked.push({ label, arrived: null, setup: '' });
    }
  }
  return { found: null, looked };
}
/** Results per link, and how much of each service's total we could check for links.
 * A total without that check is unknown, never "without a link". */
function linked(users: Accounts, owner: Owner, window: { from: string; to: string }) {
  const sources = goalSources(owner.goal);
  const { read, file, ...results } = linkReport(
    users.db,
    owner.id,
    window.from,
    window.to,
    sources,
  );
  const sum = users.db.prepare(
    "SELECT SUM(count) AS n FROM daily WHERE workspace=? AND source=? AND metric=? AND tag='' AND day BETWEEN ? AND ?",
  );
  const total = (source: (typeof sources)[number], from: string, to: string) =>
    Number(sum.get(owner.id, source, outcomeSources[source].metric, from, to)?.n ?? 0);
  const active = new Set(connected(users, owner));
  const counted = sources
    .map((source) => {
      const all = total(source, window.from, window.to),
        span = read[source];
      const checked = span ? total(source, span.first, span.last) : 0;
      return {
        label: serviceName(source),
        total: all,
        names: Object.hasOwn(linkSources, source),
        setup: linkSources[source] ?? '',
        through: span?.through ?? 0,
        without: Math.max(0, checked - (span?.through ?? 0)),
        unknown: all - checked,
        active: active.has(source),
      };
    })
    // A service that was disconnected keeps its earlier results.
    .filter((entry) => entry.active || entry.total);
  if (file.total)
    counted.push({
      label: 'Imported files',
      total: file.total,
      names: true,
      setup: '',
      through: file.through,
      without: Math.max(0, file.total - file.through),
      unknown: 0,
      active: false,
    });
  return { results, counted };
}
function allowance(users: Accounts, platform: string, now: Date) {
  const daily = isPlatform(platform) && (platforms[platform] as Platform).daily;
  return (
    (!daily || users.spend('server', 'content:' + platform, +now, daily)) &&
    users.spend('server', 'content', +now, perDay)
  );
}
/** YouTube's public pages do not reveal a channel's ID to a server. Its API does. */
export async function channelId(
  users: Accounts,
  id: string,
  input: string,
  now: Date,
  fetcher?: Fetcher,
) {
  const key = users.services.youtubeKey;
  const handle =
    /^(?:(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/)?@([\p{L}\p{N}._-]{3,30})(?:[/?#].*)?$/u.exec(
      input.trim(),
    )?.[1];
  if (!key || !handle) return input;
  if (!users.spend(id, 'channel', +now, 10) || !users.spend('server', 'channel', +now, 5000))
    throw new RiscontroError('CONFIG', 'Too many channel lookups today. Use the channel ID.');
  const get = contentTransport(fetcher, {
    host: 'youtube.googleapis.com',
    headers: { 'X-Goog-Api-Key': key },
    label: 'YouTube',
  });
  const answer = object(
    json(
      await get(
        'https://youtube.googleapis.com/youtube/v3/channels?' +
          new URLSearchParams({ part: 'id', forHandle: handle }),
      ),
    ),
  );
  const [channel] = Array.isArray(answer.items) ? answer.items : [];
  if (!channel)
    throw new RiscontroError('CONFIG', 'YouTube has no channel called @' + handle + '.');
  return text(object(channel).id);
}
/** First setup and new workspaces accept the same channel names. */
export async function withChannels(
  users: Accounts,
  id: string,
  input: unknown,
  now: Date,
  fetcher?: Fetcher,
) {
  const accounts = (input as { accounts?: unknown } | null)?.accounts;
  if (!users.services.youtubeKey || !Array.isArray(accounts) || accounts.length > 10) return input;
  const resolved = [];
  for (const entry of accounts as { platform?: unknown; handle?: unknown }[])
    resolved.push(
      typeof entry?.handle === 'string' &&
        (entry.platform === 'youtube' ||
          (!entry.platform && platformOf(entry.handle) === 'youtube'))
        ? { ...entry, handle: await channelId(users, id, entry.handle, now, fetcher) }
        : entry,
    );
  return { ...(input as object), accounts: resolved };
}
/** Undefined means that the daily allowance is spent. The scheduled check still runs. */
async function check(
  users: Accounts,
  owner: Owner,
  account: { platform: string; handle: string },
  now: Date,
  fetcher?: Fetcher,
) {
  if (!users.spend(owner.id, 'contentCheck', +now, 24)) return;
  if (!allowance(users, account.platform, now)) return;
  return checkAccount(
    users.db,
    owner.id,
    account,
    now,
    fetcher,
    contentKey(users, owner.id, account.platform, account.handle),
  );
}
/** At most one request group per account and day, oldest deadline first. */
export async function contentRound(users: Accounts, now: Date, fetcher?: Fetcher) {
  const due = users.db
    .prepare(
      `SELECT c.workspace,c.platform,c.handle FROM content_accounts c
       JOIN owners o ON o.id=c.workspace LEFT JOIN links l ON l.workspace=c.workspace
       WHERE c.due<=? AND o.paused=0 AND COALESCE(l.stop,0)=0 ORDER BY c.due,c.workspace LIMIT ?`,
    )
    .all(+now, perPass);
  // Nearly all of a check is waiting for the platform, so a few run side by side.
  const queue = due.values();
  const work = async () => {
    for (const row of queue) await checkNext(row);
  };
  const checkNext = async (row: (typeof due)[number]) => {
    const workspace = String(row.workspace),
      platform = String(row.platform),
      handle = String(row.handle);
    if (!users.active(workspace) || !allowance(users, platform, now)) {
      users.db
        .prepare('UPDATE content_accounts SET due=? WHERE workspace=? AND platform=? AND handle=?')
        .run(+now + 3600000, workspace, platform, handle);
      return;
    }
    await checkAccount(
      users.db,
      workspace,
      { platform, handle },
      now,
      fetcher,
      contentKey(users, workspace, platform, handle),
    );
  };
  await Promise.all(Array.from({ length: together }, work));
  return due.length;
}
