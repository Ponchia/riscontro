import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { chmodSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { RiscontroError } from '../errors.js';
import type { Fetcher } from '../http.js';
import { localDatabase } from '../local-paths.js';
import { privateBytes } from '../private-input.js';
import { addDays, dateInZone } from '../time.js';
import { contentTemplate } from '../../web/content-csv.js';
import { batches, importFields, readPosts } from '../../web/content-import.js';
import {
  checkAccount,
  contentAccounts,
  contentSchema,
  contentCsv,
  followAccount,
  followKeyed,
  importPosts,
  unfollowAccount,
} from './library.js';
import { contentReport, type ContentReport } from './report.js';
import { platformIds, platformOf, platforms } from './platforms.js';
import { isKeyed, keyedAccounts, keyedIds, keyedPlatforms, type KeyedId } from './keyed.js';

// One local library per database file. The hosted service uses workspace IDs here.
const workspace = 'local';
interface Options {
  db?: string;
  demo?: boolean;
  days?: string;
  input?: string;
  platform?: string;
  columns?: string;
  json?: boolean;
  apply?: boolean;
}
const plain = (value: string) => value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
const count = (value: number) => value.toLocaleString('en-GB');

export function formatContent(report: ContentReport, demo = false) {
  const lines = [
    'What worked · ' +
      report.window.from +
      ' to ' +
      report.window.to +
      (demo ? ' · SYNTHETIC' : ''),
    '',
    report.suggestion.title,
    '  ' + report.suggestion.detail,
  ];
  if (report.best.length) {
    lines.push('', 'Better than usual');
    for (const post of report.best)
      lines.push(
        '  ' + (post.multiple!.toFixed(1) + '×').padEnd(6) + post.label.padEnd(16) + post.title,
      );
  }
  if (report.again.length) {
    lines.push('', 'Worth sharing again');
    for (const post of report.again)
      lines.push(
        '  ' +
          (post.multiple!.toFixed(1) + '×').padEnd(6) +
          post.label.padEnd(16) +
          post.title +
          ', ' +
          post.published,
      );
  }
  const young = report.posts.filter((post) => post.pace);
  if (young.length) {
    lines.push('', 'New posts, against others at the same age');
    for (const post of young.slice(0, 5))
      lines.push(
        '  ' +
          (post.pace!.multiple.toFixed(1) + '×').padEnd(6) +
          post.label.padEnd(16) +
          post.title +
          ', after ' +
          post.pace!.days +
          ' days',
      );
  }
  if (report.patterns.length) {
    lines.push('', 'What tends to work');
    for (const p of report.patterns.slice(0, 8))
      lines.push(
        '  ' +
          (p.multiple.toFixed(1) + '×').padEnd(6) +
          p.name +
          ' (' +
          p.posts +
          ' posts' +
          (p.clear ? ')' : ', could be chance)'),
      );
  }
  if (report.platforms.length) {
    lines.push('', 'By platform');
    for (const p of report.platforms)
      lines.push(
        '  ' +
          p.label.padEnd(16) +
          p.posts +
          (p.posts === 1 ? ' post' : ' posts') +
          (p.usual === null
            ? p.metric
              ? ', not enough settled posts to compare'
              : ', no counts yet'
            : ', usually ' + count(Math.round(p.usual)) + ' ' + p.metric) +
          (p.week === null ? '' : ', ' + count(Math.round(p.week)) + ' in the first week'),
      );
    lines.push('', 'Usual means the median of posts at least seven days old on the same platform.');
  }
  const known = report.accounts.filter((account) => account.audience);
  if (known.length) {
    lines.push('', 'Followers and subscribers');
    for (const { label, name, handle, audience } of known) {
      const { value, since } = audience!;
      const change = since ? value - since.value : 0;
      lines.push(
        '  ' +
          label.padEnd(16) +
          count(value) +
          (since
            ? ' (' + (change > 0 ? '+' : '') + count(change) + ' since ' + since.day + ')'
            : '') +
          ' · ' +
          (name ?? handle),
      );
    }
  }
  for (const account of report.accounts)
    if (account.issue) lines.push('', account.label + ' ' + account.handle + ': ' + account.issue);
  return lines.map(plain).join('\n');
}

function seed(db: DatabaseSync, now: Date) {
  const topics = ['pricing', 'clients', 'contracts', 'studio'];
  const today = dateInZone(now);
  importPosts(
    db,
    workspace,
    Array.from({ length: 24 }, (_, i) => {
      const topic = topics[i % 4]!,
        platform = i % 3 === 0 ? 'newsletter' : 'linkedin';
      const views = (topic === 'pricing' ? 1900 : 760) + ((i * 137) % 260) + (i === 5 ? 1500 : 0);
      return {
        date: addDays(today, -(i * 3 + 2)),
        platform,
        title: 'Sample ' + topic + ' post ' + (24 - i),
        topic,
        views,
        likes: Math.round(views / 40),
        comments: i % 5,
      };
    }),
    now,
  );
}

const keyName = (platform: KeyedId) => platform.toUpperCase() + '_API_KEY';
/** Read for this run only. The library file never holds a key. */
const environmentKey = (platform: KeyedId) => process.env[keyName(platform)]?.trim() || undefined;

/** A file we do not know needs its columns named, for example date=Sent,title=Subject. */
async function recognize(bytes: Uint8Array, options: Options) {
  try {
    const found = await readPosts(bytes);
    if ('rows' in found) return found;
    if (!options.columns || !options.platform)
      throw new RiscontroError(
        'SCHEMA',
        'This export is new to us. Its columns are: ' +
          found.headers.filter(Boolean).map(plain).join(', ') +
          '. Add --platform newsletter --columns "date=COLUMN,title=COLUMN,views=COLUMN". Fields: ' +
          importFields.join(', ') +
          '.',
      );
    const columns: Record<string, number> = {};
    for (const pair of options.columns.split(',')) {
      const [field, ...rest] = pair.split('=');
      const at = found.headers.findIndex(
        (h) => h.toLowerCase() === rest.join('=').trim().toLowerCase(),
      );
      if (!importFields.includes(field!.trim()) || at < 0)
        throw new RiscontroError('CONFIG', 'Check this column: ' + plain(pair) + '.');
      columns[field!.trim()] = at;
    }
    return await readPosts(bytes, { sheet: found.sheet, platform: options.platform, columns });
  } catch (error) {
    if (error instanceof RiscontroError) throw error;
    throw new RiscontroError('SCHEMA', (error as Error).message);
  }
}

export async function contentCli(
  args: readonly string[],
  options: Options,
  now: Date,
  fetcher?: Fetcher,
) {
  const action = args[0] ?? 'report';
  if (action === 'template') {
    console.log(contentTemplate.trimEnd());
    return 0;
  }
  if (options.demo && action !== 'report')
    throw new RiscontroError('CONFIG', 'The demo is read-only. Use riscontro content --demo.');
  const path = options.demo
    ? ':memory:'
    : resolve(options.db ?? join(dirname(localDatabase()), 'content.db'));
  if (path !== ':memory:') {
    if (!['add', 'import'].includes(action) && !existsSync(path))
      throw new RiscontroError(
        'CONFIG',
        'No content library yet. Run riscontro content add bluesky NAME, or try riscontro content --demo.',
      );
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(path);
  try {
    if (path !== ':memory:') chmodSync(path, 0o600);
    db.exec('PRAGMA busy_timeout=5000');
    contentSchema(db);
    const write = (value: unknown, text: string) =>
      console.log(options.json ? JSON.stringify(value, null, 2) : text);
    switch (action) {
      case 'report': {
        if (options.demo) seed(db, now);
        const report = contentReport(db, workspace, now, Number(options.days ?? 90), true);
        write(
          { schemaVersion: 1, demo: !!options.demo, ...report },
          formatContent(report, options.demo),
        );
        return 0;
      }
      case 'export':
        // Always the full library. Redirect it to a private file.
        process.stdout.write(contentCsv(db, workspace));
        return 0;
      case 'add': {
        let [, platform, handle] = args;
        // A profile link says which platform it is.
        if (platform && !handle && platformOf(platform))
          [platform, handle] = [platformOf(platform), platform];
        if (platform && isKeyed(platform)) {
          const secret = environmentKey(platform);
          if (!secret)
            throw new RiscontroError(
              'CONFIG',
              'Set ' + keyName(platform) + ' first. ' + keyedPlatforms[platform].guide,
            );
          const results = [];
          for (const entry of await keyedAccounts(platform, secret, fetcher)) {
            const saved = followKeyed(db, workspace, platform, entry, now);
            const checked = await checkAccount(db, workspace, saved, now, fetcher, secret);
            results.push({ name: entry.name, ...checked });
          }
          write(
            { results },
            results
              .map(
                (r) =>
                  plain(r.name) +
                  ': ' +
                  (r.status === 'success' ? r.posts + ' posts found' : r.message),
              )
              .join('\n'),
          );
          return results.some((r) => r.status === 'failed') ? 2 : 0;
        }
        if (!platform || !handle)
          throw new RiscontroError(
            'CONFIG',
            'Use riscontro content add LINK or riscontro content add PLATFORM ACCOUNT. Platforms: ' +
              platformIds.map((id) => id + ' (' + platforms[id].example + ')').join(', ') +
              '. With your own key in the environment: ' +
              keyedIds.join(', ') +
              '.',
          );
        const account = followAccount(db, workspace, platform, handle, now);
        const result = await checkAccount(db, workspace, account, now, fetcher);
        write(
          result,
          result.status === 'success'
            ? 'Added. ' + result.posts + ' posts found. Run riscontro content for the report.'
            : 'Added, but the first check failed. ' + result.message,
        );
        return result.status === 'success' ? 0 : 2;
      }
      case 'remove': {
        const [, platform, handle] = args;
        if (!platform || !handle)
          throw new RiscontroError('CONFIG', 'Use riscontro content remove PLATFORM ACCOUNT.');
        const row = contentAccounts(db, workspace).find(
          (a) => a.platform === platform && a.handle.toLowerCase() === handle.toLowerCase(),
        );
        if (!row) throw new RiscontroError('NOT_FOUND', 'This account is not in your library.');
        unfollowAccount(db, workspace, row.platform, row.handle);
        write({ removed: true }, 'Removed. Saved posts stay in the library.');
        return 0;
      }
      case 'sync': {
        const accounts = contentAccounts(db, workspace);
        if (!accounts.length)
          throw new RiscontroError('CONFIG', 'No accounts yet. Run riscontro content add first.');
        const results = [];
        for (const account of accounts)
          results.push(
            await checkAccount(
              db,
              workspace,
              account,
              now,
              fetcher,
              isKeyed(account.platform) ? environmentKey(account.platform) : undefined,
            ),
          );
        write(
          { results },
          results
            .map(
              (r) =>
                r.platform +
                ' ' +
                r.handle +
                ': ' +
                (r.status === 'success' ? r.posts + ' posts, ' + r.added + ' new' : r.message),
            )
            .join('\n'),
        );
        return results.some((r) => r.status === 'failed') ? 2 : 0;
      }
      case 'import': {
        if (!options.input)
          throw new RiscontroError('CONFIG', 'Use riscontro content import --input posts.csv.');
        const bytes = await privateBytes(options.input, 8 * 1024 * 1024);
        const found = await recognize(bytes, options);
        const result = { source: found.source, added: 0, updated: 0, skipped: found.skipped };
        for (const rows of batches(found.rows)) {
          const { added, updated } = importPosts(db, workspace, rows, now);
          result.added += added;
          result.updated += updated;
        }
        const skipped = Object.entries(found.skipped).map(([why, n]) => n + ' ' + why + ' skipped');
        write(
          result,
          found.source +
            ', ' +
            found.from +
            ' to ' +
            found.to +
            ': ' +
            [result.added + ' posts added', result.updated + ' updated', ...skipped].join(', ') +
            '.',
        );
        return 0;
      }
      default:
        throw new RiscontroError(
          'CONFIG',
          'Choose content report, add, remove, sync, import or template.',
        );
    }
  } finally {
    db.close();
  }
}
