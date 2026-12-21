import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { chmodSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { RiscontroError } from '../errors.js';
import type { Fetcher } from '../http.js';
import { localDatabase } from '../local-paths.js';
import { privateText } from '../private-input.js';
import { addDays, dateInZone } from '../time.js';
import { contentRows, contentTemplate } from '../../web/content-csv.js';
import {
  checkAccount,
  contentAccounts,
  contentSchema,
  followAccount,
  importPosts,
  unfollowAccount,
} from './library.js';
import { contentReport, type ContentReport } from './report.js';
import { platformIds, platforms } from './platforms.js';

// One local library per database file. The hosted service uses workspace IDs here.
const workspace = 'local';
interface Options {
  db?: string;
  demo?: boolean;
  days?: string;
  input?: string;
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
        '  ' + (post.multiple!.toFixed(1) + '×').padEnd(6) + post.label.padEnd(12) + post.title,
      );
  }
  if (report.patterns.length) {
    lines.push('', 'What tends to work');
    for (const p of report.patterns.slice(0, 8))
      lines.push(
        '  ' + (p.multiple.toFixed(1) + '×').padEnd(6) + p.name + ' (' + p.posts + ' posts)',
      );
  }
  if (report.platforms.length) {
    lines.push('', 'By platform');
    for (const p of report.platforms)
      lines.push(
        '  ' +
          p.label.padEnd(14) +
          p.posts +
          (p.posts === 1 ? ' post' : ' posts') +
          (p.usual === null
            ? p.metric
              ? ', not enough settled posts to compare'
              : ', no counts yet'
            : ', usually ' + count(Math.round(p.usual)) + ' ' + p.metric),
      );
    lines.push('', 'Usual means the median of posts at least seven days old on the same platform.');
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
        const report = contentReport(db, workspace, now, Number(options.days ?? 90));
        write(
          { schemaVersion: 1, demo: !!options.demo, ...report },
          formatContent(report, options.demo),
        );
        return 0;
      }
      case 'add': {
        const [, platform, handle] = args;
        if (!platform || !handle)
          throw new RiscontroError(
            'CONFIG',
            'Use riscontro content add PLATFORM ACCOUNT. Platforms: ' +
              platformIds.map((id) => id + ' (' + platforms[id].example + ')').join(', ') +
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
          results.push(await checkAccount(db, workspace, account, now, fetcher));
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
        let rows;
        try {
          rows = contentRows(await privateText(options.input, 1024 * 1024));
        } catch (error) {
          if (error instanceof RiscontroError) throw error;
          throw new RiscontroError('SCHEMA', (error as Error).message);
        }
        const result = importPosts(db, workspace, rows, now);
        write(result, result.added + ' posts added, ' + result.updated + ' updated.');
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
