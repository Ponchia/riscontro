import * as z from 'zod/mini';
import type { Accounts, Owner } from './accounts.js';
import type { Fetcher } from '../http.js';
import { RiscontroError, invariant } from '../errors.js';
import {
  checkAccount,
  contentAccounts,
  followAccount,
  importPosts,
  removePost,
  setTitle,
  setTopic,
  unfollowAccount,
} from '../content/library.js';
import { contentReport } from '../content/report.js';
import {
  isPlatform,
  manualPlatforms,
  platformIds,
  platforms,
  type Platform,
} from '../content/platforms.js';
import { prefs } from './signals.js';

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
}));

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
        z.strictObject({ days: z.union([z.literal(30), z.literal(90), z.literal(365)]) }),
        value,
      );
      const report = contentReport(db, id, now, days);
      return {
        ...report,
        posts: report.posts.slice(0, shownPosts),
        omitted: Math.max(0, report.posts.length - shownPosts),
        available: platformChoices,
        manual: manualPlatforms,
      };
    }
    case 'content-follow': {
      const { platform, handle } = read(account, value);
      if (prefs(users, id).stop)
        throw new RiscontroError('CONFIG', 'Allow connections in Settings first.');
      const saved = followAccount(db, id, platform, handle, now);
      return { checked: await check(users, owner, saved, now, fetcher) };
    }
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
function allowance(users: Accounts, platform: string, now: Date) {
  const daily = isPlatform(platform) && (platforms[platform] as Platform).daily;
  return (
    (!daily || users.spend('server', 'content:' + platform, +now, daily)) &&
    users.spend('server', 'content', +now, perDay)
  );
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
  return checkAccount(users.db, owner.id, account, now, fetcher);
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
    await checkAccount(users.db, workspace, { platform, handle }, now, fetcher);
  };
  await Promise.all(Array.from({ length: together }, work));
  return due.length;
}
