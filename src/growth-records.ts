import * as z from 'zod/mini';
import { invariant } from './errors.js';
import { day, range } from './time.js';
import { discussionSnapshot } from './discussion-changes.js';

export const historyPrefix = 'growth:history:';
export const campaignPrefix = 'growth:campaign:';
const slug = z.string().check(z.regex(/^[a-z][a-z0-9_-]{0,63}$/));
const label = z.string().check(z.minLength(1), z.maxLength(80), z.regex(/^[^\x00-\x1f\x7f]+$/));
const schema = z.strictObject({
  id: slug,
  label,
  channel: label,
  from: z.string(),
  to: z.string(),
});
export function campaignRecord(input: unknown) {
  const result = schema.safeParse(input);
  invariant(result.success, 'Use a campaign ID, label, channel and from/to dates.');
  const c = result.data;
  invariant(c.label.trim() && c.channel.trim(), 'Campaign name and channel must not be blank.');
  range(c.from, c.to, 31);
  return c;
}

const reading = z.strictObject({
  on: z.string(),
  counts: z.partialRecord(
    z.enum([
      'Comments',
      'Likes',
      'Replies',
      'Reactions',
      'Reposts',
      'Points',
      'Favourites',
      'Boosts',
      'Views',
      'Answers',
    ]),
    z.int().check(z.gte(0)),
  ),
});
type Reading = z.infer<typeof reading>;
export function parseReadings(value: string, published: string) {
  const parsed = z.array(reading).check(z.maxLength(90)).safeParse(JSON.parse(value));
  invariant(parsed.success, 'Invalid discussion history.');
  let previous = '';
  for (const sample of parsed.data) {
    invariant(
      day(sample.on) >= published && sample.on > previous && Object.keys(sample.counts).length,
      'Invalid observation order.',
    );
    previous = sample.on;
  }
  return parsed.data;
}
function sample(title: string): Reading | undefined {
  const parsed = discussionSnapshot(title);
  if (!parsed || parsed.stamp === 'Saved file' || !parsed.counts.size) return;
  return { on: day(parsed.stamp.split(' ')[1]!), counts: Object.fromEntries(parsed.counts) };
}

// The last reading on one UTC date wins. Never invent an observation date
// for an undated file or fill missing counters from a different reading.
export function updateReadings(
  raw: string | undefined,
  published: string,
  previous: string | undefined,
  current: string,
) {
  const next = sample(current);
  if (!next) return;
  const rows = raw ? parseReadings(raw, published) : [];
  const prior = previous && sample(previous);
  if (prior && !rows.length && prior.on >= published) rows.push(prior);
  invariant(
    next.on >= published && (!rows.length || rows.at(-1)!.on <= next.on),
    'Discussion checks must be chronological.',
  );
  if (rows.at(-1)?.on === next.on) rows.pop();
  rows.push(next);
  return JSON.stringify(rows.slice(-90));
}

export function checkGrowthArchive(
  rows: Record<string, unknown>[],
  notes: Record<string, unknown>[],
  projects: Set<string>,
) {
  invariant(Array.isArray(rows) && rows.length <= 104800, 'Invalid impact record count.');
  const posts = new Map(notes.filter((n) => n.kind === 'note').map((n) => [n.id, n.date]));
  const keys = new Set<string>();
  const counts = new Map<string, number>();
  let bytes = 0;
  for (const row of rows) {
    const { key, value } = row;
    invariant(
      typeof key === 'string' && typeof value === 'string' && !keys.has(key),
      'Invalid or duplicate impact record.',
    );
    bytes += new TextEncoder().encode(value).length;
    invariant(bytes <= 16777216, 'Impact archive exceeds 16 MiB.');
    keys.add(key);
    if (key.startsWith(historyPrefix)) {
      const id = key.slice(historyPrefix.length);
      invariant(
        /^mention:[a-z][a-z0-9_-]{0,63}:[a-f0-9]{64}$/.test(id) && posts.has(id),
        'Unknown discussion history.',
      );
      parseReadings(value, String(posts.get(id)));
    } else {
      const data = campaignRecord(JSON.parse(value));
      const project = key.split(':')[2]!;
      invariant(
        key === campaignPrefix + project + ':' + data.id && projects.has(project),
        'Invalid campaign project.',
      );
      counts.set(project, (counts.get(project) ?? 0) + 1);
      invariant(counts.get(project)! <= 24, 'Too many campaigns.');
    }
  }
}
