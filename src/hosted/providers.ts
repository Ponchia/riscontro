import { HttpClient, type Fetcher } from '../http.js';
import { Credentials } from '../auth.js';
import { parseConfig } from '../config.js';
import { collect } from '../collectors/index.js';
import { array, number, object, text } from '../validation.js';
import { invariant } from '../errors.js';
import { addDays, day, dateInZone, type DateRange } from '../time.js';
import { searchHeaders } from './google.js';
import { pageFindings, type Reading } from './signals.js';
import type { GoogleAccess } from './accounts.js';
import { defaultRoles } from './public-reports.js';
import type { Tools } from './settings.js';
import { remote, form, post } from './remote.js';
import { nodeSelfHosted } from '../selfhost/node-transport.js';

const count = (value: unknown) => number(value, 'count', true);
export type Item = {
  name: string;
  detail: string;
  url?: string;
  days?: number;
  kept?: boolean;
  expires?: number;
};
export type Snapshot = { note: string; items: Item[]; date: string };
export type Result = { snapshot: Snapshot; rows?: Reading[] };
export type PageHistory = ReturnType<typeof pageFindings>;

export async function searchPages(access: GoogleAccess, window: DateRange, fetcher?: Fetcher) {
  const http = new HttpClient(fetcher, 8000, undefined, 768 * 1024, 2, false);
  const headers = await searchHeaders(http, access);
  const site = 'https://' + access.host + '/';
  const raw = object(
    await http.json(
      'https://www.googleapis.com/webmasters/v3/sites/' +
        encodeURIComponent(site) +
        '/searchAnalytics/query',
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startDate: window.from,
          endDate: window.to,
          dimensions: ['date', 'page'],
          aggregationType: 'byPage',
          type: 'web',
          dataState: 'final',
          rowLimit: 2501,
        }),
      },
    ),
  );
  invariant(raw.responseAggregationType === 'byPage', 'Expected page data.');
  const rows = raw.rows === undefined ? [] : array(raw.rows);
  invariant(rows.length <= 2500, 'Search report truncated.');
  const points = rows.flatMap((r) => {
    const row = object(r),
      keys = array(row.keys),
      date = day(text(keys[0]));
    invariant(
      keys.length === 2 && date >= window.from && date <= window.to,
      'Unexpected calendar.',
    );
    const u = new URL(text(keys[1]));
    if (
      u.origin + '/' !== site ||
      u.search ||
      u.hash ||
      u.username ||
      u.password ||
      u.pathname.length > 180 ||
      u.pathname.startsWith('//')
    )
      return [];
    return [
      { date, path: u.pathname, impressions: count(row.impressions), clicks: count(row.clicks) },
    ];
  });
  return pageFindings(points, addDays(window.to, -6));
}

export async function analytics(
  grant: NonNullable<Tools['analytics']>[number],
  host: string,
  window: DateRange,
  now: Date,
  fetcher?: Fetcher,
) {
  const config = parseConfig(grant.config),
    r = config.resources[0],
    c = config.connections[0];
  invariant(
    config.resources.length === 1 &&
      config.connections.length === 1 &&
      c &&
      r &&
      r.connection === c.id &&
      c.provider === r.provider,
    'Expected one analytics source.',
  );
  invariant(
    (r.provider === 'plausible' && r.siteId === host) ||
      (r.provider === 'matomo' &&
        r.hostname === host &&
        !r.pathPrefix &&
        r.groups.includes('traffic')) ||
      (r.provider === 'bing' && r.siteUrl === 'https://' + host + '/') ||
      (r.provider === 'umami' &&
        config.projects.some((p) =>
          p.websites?.some((s) => s.hostname === host && s.sources.includes(r.id)),
        )),
    'Unmatched website.',
  );
  const key = c.apiKeyEnv ?? c.tokenEnv;
  invariant(key, 'Missing analytics configuration.');
  const http = new HttpClient(fetcher, 8000, undefined, 768 * 1024, 4, false);
  const result = await collect(r, r.provider === 'bing' ? 'totals' : 'traffic', {
    config,
    now,
    http,
    credentials: new Credentials({ [key]: grant.token }, http),
    window,
    bindings: c.selfHosted ? { selfHosted: nodeSelfHosted(process.env) } : undefined,
  });
  const rows: Reading[] = result.observations.flatMap((o) => {
    const metric = o.metric.split('.')[1]!;
    if (
      !['pageviews', 'clicks', 'visits', 'impressions'].includes(metric) ||
      o.from !== o.to ||
      o.from < window.from ||
      o.from > window.to
    )
      return [];
    return [{ source: r.provider, day: o.from, metric, count: count(o.value) }];
  });
  if (grant.goal) {
    invariant(r.provider === 'plausible' && !c.selfHosted, 'Use an approved hosted goal.');
    const filters = [['is', 'event:goal', [grant.goal]]];
    const response = object(
      await http.json(
        'https://plausible.io/api/v2/query',
        post(
          {
            site_id: host,
            date_range: [window.from, window.to],
            metrics: ['events'],
            dimensions: ['time:day'],
            filters,
            include: { imports: false },
            pagination: { limit: 32, offset: 0 },
          },
          grant.token,
        ),
      ),
    );
    const data = array(response.results);
    const echo = object(response.query);
    invariant(
      data.length < 32 &&
        echo.site_id === host &&
        JSON.stringify(echo.filters) === JSON.stringify(filters) &&
        JSON.stringify(echo.metrics) === '["events"]' &&
        JSON.stringify(echo.dimensions) === '["time:day"]' &&
        !object(response.meta ?? {}).imports_included,
      'Unexpected goal scope.',
    );
    for (const v of data) {
      const point = object(v),
        d = day(text(array(point.dimensions)[0]));
      invariant(d >= window.from && d <= window.to, 'Unexpected goal date.');
      rows.push({
        source: 'plausible',
        metric: 'goals',
        day: d,
        count: count(array(point.metrics)[0]),
      });
    }
  }
  return rows;
}

export async function gaReport(
  credentials: NonNullable<Tools['ga4']>,
  window: DateRange,
  fetcher?: Fetcher,
  campaign?: string,
) {
  const token = object(
    await remote(
      fetcher,
      'https://oauth2.googleapis.com/token',
      form({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        refresh_token: credentials.refreshToken,
        grant_type: 'refresh_token',
      }),
    ),
  );
  const data = object(
    await remote(
      fetcher,
      'https://analyticsdata.googleapis.com/v1beta/properties/' +
        credentials.property +
        ':runReport',
      post(
        {
          dateRanges: [{ startDate: window.from, endDate: window.to }],
          dimensions: [{ name: 'date' }],
          metrics: [{ name: 'sessions' }, { name: 'keyEvents' }],
          limit: '366',
          ...(campaign
            ? {
                dimensionFilter: {
                  filter: {
                    fieldName: 'sessionCampaignName',
                    stringFilter: { matchType: 'EXACT', value: campaign, caseSensitive: true },
                  },
                },
              }
            : {}),
        },
        text(token.access_token),
      ),
    ),
  );
  const rows = array(data.rows ?? []),
    metadata = object(data.metadata ?? {});
  invariant(
    !metadata.subjectToThresholding &&
      !metadata.dataLossFromOtherRow &&
      !metadata.samplingMetadatas &&
      (data.rowCount ?? 0) === rows.length &&
      rows.length <= 365,
    'Incomplete analytics data.',
  );
  invariant(
    array(data.metricHeaders)
      .map((x) => object(x).name)
      .join(',') === 'sessions,keyEvents' &&
      object(array(data.dimensionHeaders)[0]).name === 'date',
    'Wrong report.',
  );
  const timeZone = metadata.timeZone === undefined ? undefined : text(metadata.timeZone);
  if (timeZone) invariant(/^[A-Za-z0-9_+/-]{1,64}$/.test(timeZone), 'Invalid calendar.');
  return {
    timeZone,
    rows: rows.flatMap((x) => {
      const row = object(x),
        stamp = text(object(array(row.dimensionValues)[0]).value);
      invariant(/^\d{8}$/.test(stamp), 'Expected a date.');
      const date = day(stamp.slice(0, 4) + '-' + stamp.slice(4, 6) + '-' + stamp.slice(6));
      invariant(date >= window.from && date <= window.to, 'Date out of range.');
      return ['sessions', campaign ? 'goals' : 'key_events'].map((metric, i) => {
        const raw = text(object(array(row.metricValues)[i]).value);
        invariant(/^\d+(?:\.0+)?$/.test(raw), 'Only whole event counts are supported.');
        return {
          source: campaign ? 'campaign' : 'ga4',
          day: date,
          count: count(Number(raw)),
          metric,
          tag: campaign,
        };
      });
    }),
  };
}

export async function responseQueue(
  repository: string,
  now: Date,
  fetcher?: Fetcher,
  staff: string[] = defaultRoles,
): Promise<Snapshot> {
  invariant(/^[\w-]+\/[\w-][\w.-]*$/.test(repository), 'Invalid repository.');
  const base = 'https://api.github.com/repos/' + repository;
  const get = async (path: string) => array(await remote(fetcher, base + path));
  const issues = await get('/issues?state=open&sort=created&direction=asc&per_page=10');
  const items: Item[] = [],
    times: number[] = [];
  let reviewed = 0;
  for (const raw of issues) {
    const issue = object(raw),
      author = object(issue.user);
    if (author.type !== 'User' || staff.includes(String(issue.author_association))) continue;
    if (reviewed++ >= 4) break;
    const id = count(issue.number),
      pr = !!issue.pull_request,
      created = Date.parse(text(issue.created_at));
    invariant(Number.isFinite(created) && created <= +now, 'Invalid issue date.');
    const comments =
      count(issue.comments) > 0 ? await get('/issues/' + id + '/comments?per_page=30') : [];
    const reviews = pr ? await get('/pulls/' + id + '/reviews?per_page=30') : [];
    const first = [...comments, ...reviews]
      .map((objectRow) => object(objectRow))
      .filter(
        (x) =>
          x.user &&
          object(x.user).type === 'User' &&
          object(x.user).login !== author.login &&
          staff.includes(String(x.author_association)),
      )
      .map((x) => Date.parse(text(x.submitted_at ?? x.created_at)))
      .filter((t) => t >= created)
      .sort((a, b) => a - b)[0];
    const age = Math.floor((+now - created) / 86400000);
    if (first) times.push((first - created) / 3600000);
    const partial = comments.length < count(issue.comments) || reviews.length >= 30;
    items.push({
      name: (pr ? 'PR #' : 'Issue #') + id,
      detail: first
        ? 'First observed staff response after ' + Math.round((first - created) / 3600000) + ' h'
        : partial
          ? 'Incomplete conversation'
          : age + ' days without a staff response',
      url: 'https://github.com/' + repository + (pr ? '/pull/' : '/issues/') + id,
      ...(!first && !partial ? { days: age } : {}),
    });
  }
  times.sort((a, b) => a - b);
  const median = times.length
    ? (times[Math.floor((times.length - 1) / 2)]! + times[Math.floor(times.length / 2)]!) / 2
    : null;
  return {
    items,
    date: dateInZone(now),
    note:
      'Up to four external threads among the ten oldest open issues and PRs. Staff comments and submitted reviews only.' +
      (median === null
        ? ''
        : ' Median observed response ' +
          Math.round(median) +
          ' h for ' +
          times.length +
          ' answered.'),
  };
}

export async function packageStats(
  name: string,
  system: 'NPM' | 'PYPI',
  version: string,
  now: Date,
  fetcher?: Fetcher,
): Promise<Snapshot> {
  invariant(
    /^[\w][\w.+-]{0,60}$/.test(version) && name !== '.' && name !== '..',
    'Invalid version.',
  );
  const raw = object(
    await remote(
      fetcher,
      'https://api.deps.dev/v3alpha/systems/' +
        system +
        '/packages/' +
        encodeURIComponent(name) +
        '/versions/' +
        encodeURIComponent(version) +
        ':dependents',
    ),
  );
  return {
    date: dateInZone(now),
    note: 'Public packages known to deps.dev for ' + name + ' ' + version + '. Counts can overlap.',
    items: [
      { name: 'Direct dependents', detail: String(count(raw.directDependentCount)) },
      { name: 'Indirect dependents', detail: String(count(raw.indirectDependentCount)) },
    ],
  };
}

export function linkedinItem(row: Record<string, unknown>, organization: string): Item | undefined {
  if (
    row.action !== 'SHARE_MENTION' ||
    row.organizationalEntity !== 'urn:li:organization:' + organization
  )
    return;
  const urn = [row.generatedActivity, row.sourcePost].find(
    (v): v is string => typeof v === 'string' && /^urn:li:activity:\d+$/.test(v),
  );
  if (urn)
    return {
      name: 'Organization mention',
      detail: urn,
      url: 'https://www.linkedin.com/feed/update/' + urn + '/',
    };
}

export async function channels(
  provider: string,
  tools: Tools,
  now: Date,
  fetcher?: Fetcher,
): Promise<Result> {
  const date = dateInZone(now);
  if (provider === 'youtube' && tools.youtube) {
    const { term, key } = tools.youtube;
    const resp = object(
      await remote(
        fetcher,
        'https://www.googleapis.com/youtube/v3/search?' +
          new URLSearchParams({
            part: 'snippet',
            type: 'video',
            q: term,
            maxResults: '10',
            order: 'date',
          }),
        { headers: { 'X-Goog-Api-Key': key } },
      ),
    );
    const items = array(resp.items)
      .slice(0, 10)
      .map((i) => {
        const v = object(i),
          id = text(object(v.id).videoId);
        invariant(/^[\w-]{11}$/.test(id), 'Bad video ID.');
        return {
          name: text(object(v.snippet).title).slice(0, 120),
          detail: 'Review this keyword match',
          url: 'https://www.youtube.com/watch?v=' + id,
        };
      });
    return {
      snapshot: {
        items,
        date,
        note: 'Latest keyword candidates. A match may refer to a different project.',
      },
    };
  }
  if (provider === 'linkedin' && tools.linkedin && 'token' in tools.linkedin) {
    const { token, organization, version } = tools.linkedin;
    const r = object(
      await remote(
        fetcher,
        'https://api.linkedin.com/rest/organizationalEntityNotifications?q=criteria&actions=List(SHARE_MENTION)&organizationalEntity=' +
          encodeURIComponent('urn:li:organization:' + organization),
        {
          headers: {
            Authorization: 'Bearer ' + token,
            'LinkedIn-Version': version,
            'X-Restli-Protocol-Version': '2.0.0',
          },
        },
      ),
    );
    const items = new Map<string, Item>();
    for (const entry of array(r.elements)) {
      const item = linkedinItem(object(entry), organization);
      if (item) items.set(item.detail, item);
    }
    return {
      snapshot: {
        date,
        note: 'Authorized organization mentions from the latest response.',
        items: [...items.values()].slice(0, 20),
      },
    };
  }
  if (provider === 'mailchimp' && tools.mailchimp) {
    const { campaign, key, region } = tools.mailchimp;
    invariant(campaign !== '.' && campaign !== '..', 'Invalid campaign.');
    const r = object(
      await remote(
        fetcher,
        'https://' +
          region +
          '.api.mailchimp.com/3.0/reports/' +
          campaign +
          '?fields=id,send_time,emails_sent,clicks.clicks_total,unsubscribed',
        {
          headers: { Authorization: 'Basic ' + Buffer.from('riscontro:' + key).toString('base64') },
        },
      ),
    );
    invariant(r.id === campaign, 'Wrong campaign.');
    const values = {
      sent: count(r.emails_sent),
      clicks: count(object(r.clicks).clicks_total),
      unsubscribed: count(r.unsubscribed),
    };
    return {
      snapshot: {
        date,
        note: 'Campaign ' + campaign + ' · lifetime report by send date.',
        items: Object.entries(values).map(([name, value]) => ({ name, detail: String(value) })),
      },
      rows: Object.entries(values).map(([metric, value]) => ({
        source: provider,
        day: day(text(r.send_time).slice(0, 10)),
        metric,
        tag: campaign,
        count: value,
      })),
    };
  }
  invariant(provider === 'stripe' && tools.stripe, 'No provider grant.');
  const end = Date.parse(date + 'T00:00Z') / 1000;
  const r = object(
    await remote(
      fetcher,
      'https://api.stripe.com/v1/balance_transactions?limit=100&created%5Bgte%5D=' +
        (end - 14 * 86400) +
        '&created%5Blt%5D=' +
        end,
      { headers: { Authorization: 'Bearer ' + tools.stripe } },
    ),
  );
  invariant(r.has_more === false, 'Financial report truncated.');
  const totals = new Map<string, Reading>();
  for (const t of array(r.data)) {
    const row = object(t),
      category = row.reporting_category;
    if (category !== 'charge' && category !== 'refund') continue;
    const tag = text(row.currency).toUpperCase(),
      d = dateInZone(new Date(count(row.created) * 1000));
    invariant(
      typeof row.amount === 'number' &&
        Number.isSafeInteger(row.amount) &&
        typeof row.fee === 'number' &&
        row.fee >= 0,
      'Unsupported transaction.',
    );
    for (const [metric, value] of [
      [category === 'charge' ? 'payments' : 'refunds', Math.abs(row.amount)],
      ['fees', count(row.fee)],
    ] as const) {
      const key = d + tag + metric;
      totals.set(key, {
        day: d,
        source: provider,
        metric,
        tag,
        count: (totals.get(key)?.count ?? 0) + value,
      });
    }
  }
  return {
    rows: [...totals.values()],
    snapshot: {
      date,
      note: 'Fourteen completed UTC days. Charge and refund entries only, in currency minor units. No net revenue inferred.',
      items: [],
    },
  };
}
