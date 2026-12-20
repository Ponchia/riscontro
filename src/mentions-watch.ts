import * as z from 'zod/mini';
import type { Config } from './config.js';
import { RiscontroError, safeError } from './errors.js';
import { discussionSources } from './collectors/discussions.js';
import type { Fetcher } from './http.js';
import type { Annotation } from './model.js';
import { quotaDirectory } from './stack-quota.js';
import { summarizeChanges, watchChanges } from './discussion-changes.js';
import {
  discussionConfig,
  discussionEntries,
  discussionTimeline,
  prepareSearch,
  readDiscussionPage,
} from './mentions.js';

import { maxRequests as requestLimit, maxSearches } from '../web/watch-rules.js';

const selector = z.strictObject({
  project: z.string(),
  resource: z.string(),
  source: z.enum(discussionSources),
  tag: z.optional(z.string()),
  account: z.optional(z.string()),
});
const policy = z.strictObject({
  ignore: z.optional(z.array(z.string()).check(z.maxLength(500))),
  maxRequests: z.int().check(z.gte(1), z.lte(requestLimit)),
  searches: z.array(selector).check(z.minLength(1), z.maxLength(maxSearches)),
});

type Page = Awaited<ReturnType<typeof readDiscussionPage>>;
type Outcome = {
  index: number;
  status: 'preview' | 'applied' | 'failed';
  code?: string;
  failedSearch?: number;
  matches?: number;
  adds?: number;
  refreshes?: number;
  activity?: ReturnType<typeof summarizeChanges>;
  changes?: ReturnType<typeof watchChanges>;
  ignored?: number;
  unchanged?: number;
  published?: number;
};
function plan(config: Config, input: unknown, live: boolean) {
  const parsed = policy.safeParse(input);
  if (!parsed.success)
    throw new RiscontroError(
      'CONFIG',
      'Use 1–100 project searches, a maxRequests limit of 1–20 and up to 500 optional ignore IDs.',
    );
  const { searches, maxRequests } = parsed.data;
  const queries = new Map<string, ReturnType<typeof prepareSearch>['search']>();
  const projects = new Map<string, (ReturnType<typeof prepareSearch> & { index: number })[]>();
  for (const [index, entry] of searches.entries()) {
    const project = config.projects.find((p) => p.id === entry.project);
    if (!project)
      throw new RiscontroError('CONFIG', 'Unknown project at search index ' + index + '.');
    const item = prepareSearch(config, project, { ...entry, fetch: live });
    if (!item.resource.enabled)
      throw new RiscontroError('CONFIG', 'Watchlists require enabled resources.');
    const group = projects.get(project.id) ?? [];
    if (group.some((p) => p.search.url === item.search.url))
      throw new RiscontroError('CONFIG', 'Repeated project search at index ' + index + '.');
    group.push({ ...item, index });
    projects.set(project.id, group);
    queries.set(item.search.url, item.search);
  }
  if (queries.size > maxRequests)
    throw new RiscontroError(
      'ROW_LIMIT',
      'Planned searches exceed maxRequests. Split the list or narrow its scope.',
    );
  const ignore = new Set<string>();
  for (const id of parsed.data.ignore ?? []) {
    const match = /^mention:([a-z][a-z0-9_-]{0,63}):[a-f0-9]{64}$/.exec(id);
    if (!match || !projects.has(match[1]!) || ignore.has(id))
      throw new RiscontroError(
        'CONFIG',
        'Use unique discussion IDs from projects in this watchlist.',
      );
    ignore.add(id);
  }
  return { queries, projects, maxRequests, ignore };
}

/** One SQLite installation. Validate the entire manifest before network
 * access. Share only parsed public matches within this invocation and keep
 * each project atomic if a second provider is unavailable. */
export async function watchMentions(
  path: string,
  input: unknown,
  options: { fetch?: boolean; apply?: boolean; 'quota-root'?: string; changes?: boolean },
  now: Date,
  expected?: Config,
  fetcher?: Fetcher,
) {
  if (options.apply && !options.fetch)
    throw new RiscontroError('CONFIG', 'Applying a watchlist requires explicit --fetch.');
  if (options.changes && !options.fetch)
    throw new RiscontroError('CONFIG', 'Use --changes only with an explicit --fetch.');
  const config = await discussionConfig(path, expected);
  const { queries, projects, maxRequests, ignore } = plan(config, input, Boolean(options.fetch));
  const stack = [...queries.values()].some((search) => search.source === 'stack-overflow');
  if (options['quota-root'] && !stack)
    throw new RiscontroError('CONFIG', 'Use --quota-root only with Stack Overflow searches.');
  const root = stack && options.fetch ? await quotaDirectory(options['quota-root']) : undefined;
  const outcomes: Outcome[] = [];
  const base = {
    mode: !options.fetch ? 'plan' : options.apply ? 'apply' : 'preview',
    projects: projects.size,
    maxRequests,
    plannedRequests: queries.size,
    ...(ignore.size ? { ignoreRules: ignore.size } : {}),
  };
  if (!options.fetch)
    return {
      ...base,
      requests: 0,
      outcomes: [...projects.values()].map((group) => ({
        index: group[0]!.index,
        status: 'planned' as const,
      })),
    };
  const pages = new Map<string, Page>();
  const failures = new Map<string, string>();
  const paused = new Set<string>();
  let requests = 0;
  const reserve = () => {
    if (requests >= maxRequests)
      throw new RiscontroError('ROW_LIMIT', 'Watchlist request limit reached.');
    requests++;
  };
  for (const [url, search] of queries) {
    if (paused.has(search.source)) {
      failures.set(url, 'RATE_LIMIT');
      continue;
    }
    try {
      // The exact installation catalog admitted by the plan must still
      // authorize the target. No read transaction spans a provider request.
      await discussionConfig(path, config);
      pages.set(
        url,
        await readDiscussionPage(config, search, now, fetcher, undefined, reserve, root),
      );
    } catch (error) {
      const { code } = safeError(error);
      // The Stack Exchange ledger distinguishes a single tag's cooldown
      // from a method-wide wait. Check it before every remaining search.
      if (code === 'RATE_LIMIT' && search.source !== 'stack-overflow') paused.add(search.source);
      failures.set(url, code);
    }
  }
  for (const group of projects.values()) {
    const index = group[0]!.index;
    const failed = group.find((entry) => failures.has(entry.search.url));
    if (failed) {
      outcomes.push({
        index,
        status: 'failed',
        failedSearch: failed.index,
        code: failures.get(failed.search.url),
      });
      continue;
    }
    const project = group[0]!.project;
    const unique = new Map<string, Annotation>();
    let scanned = 0;
    try {
      for (const entry of group) {
        const page = pages.get(entry.search.url)!;
        scanned += page.scanned;
        for (const post of discussionEntries(entry, page, now, true)) {
          const previous = unique.get(post.id);
          if (previous && previous.date !== post.date)
            throw new RiscontroError('CONFLICT', 'A post has conflicting dates across searches.');
          if (!previous) unique.set(post.id, post);
        }
      }
      const selected = [...unique.values()].filter((p) => !ignore.has(p.id));
      const result = await discussionTimeline(path, config, project, options, {
        scanned,
        requests: 0,
        posts: selected,
      });
      const adds = result.posts.filter((p) => p.action === 'add').length;
      const refreshes = result.posts.filter((p) => p.action === 'refresh').length;
      outcomes.push({
        index,
        status: options.apply ? 'applied' : 'preview',
        matches: unique.size,
        ...(ignore.size ? { ignored: unique.size - selected.length } : {}),
        ...(options.changes ? { changes: watchChanges(result.posts) } : {}),
        adds,
        refreshes,
        activity: summarizeChanges(result.posts),
        unchanged: selected.length - adds - refreshes,
        published: options.apply ? adds + refreshes : 0,
      });
    } catch (error) {
      outcomes.push({ index, status: 'failed', code: safeError(error).code });
    }
  }
  return { ...base, requests, outcomes };
}
