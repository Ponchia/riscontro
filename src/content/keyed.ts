import { addDays, dateInZone } from '../time.js';
import { RiscontroError, invariant } from '../errors.js';
import type { Fetcher } from '../http.js';
import {
  contentTransport,
  count,
  json,
  keyedLabels,
  known,
  plainTitle,
  publicLink,
  published,
  type ContentMetric,
  type Post,
} from './platforms.js';
import { array, object, text } from '../validation.js';

type Get = (path: string) => Promise<unknown>;
export interface KeyedPlatform {
  label: string;
  /** Where the owner finds the key, in the service's own words. */
  guide: string;
  /** The service cannot limit this key to reading, so the owner is told. */
  full: boolean;
  key: RegExp;
  counts: readonly ContentMetric[];
  /** The only host that ever receives the key. */
  host(key: string): string;
  headers(key: string): Record<string, string>;
  accounts(get: Get): Promise<{ handle: string; name: string }[]>;
  read(handle: string, get: Get, now: Date): Promise<Post[]>;
  /** Subscribers right now. */
  audience?(handle: string, get: Get): Promise<number>;
}

const query = (values: Record<string, string>) => '?' + new URLSearchParams(values);
const bearer = (key: string) => ({ Authorization: 'Bearer ' + key });
const seconds = (value: unknown) => published(new Date(count(value) * 1000).toISOString());
const plainId = (value: unknown) => {
  const id = typeof value === 'number' ? String(count(value)) : text(value);
  invariant(/^[A-Za-z0-9_-]{1,80}$/.test(id), 'Unexpected identifier.');
  return id;
};
const letter = (value: unknown) =>
  plainTitle(typeof value === 'string' ? value : '', 'Issue without subject');
const link = (value: unknown) => (typeof value === 'string' ? publicLink(value) : undefined) ?? '';
const yearAgo = (now: Date) => addDays(dateInZone(now), -365);
const refused = (error: unknown) => error instanceof RiscontroError && error.code === 'AUTH';

/** Checked against each service's public API reference on 2026-12-21. */
export const keyedPlatforms = {
  beehiiv: {
    label: keyedLabels.beehiiv!,
    guide:
      'In beehiiv open Settings, then API. beehiiv asks you to verify your identity before the first key. Allow reading publications, posts and stats, nothing else.',
    full: false,
    key: /^[A-Za-z0-9_-]{20,200}$/,
    counts: ['views', 'clicks'],
    host: () => 'api.beehiiv.com',
    headers: bearer,
    async accounts(get) {
      return array(object(await get('/v2/publications?limit=10')).data).map((row) => {
        const { id, name } = object(row);
        return { handle: plainId(id), name: plainTitle(text(name)) };
      });
    },
    async read(handle, get) {
      const page = (expand: string) =>
        get(
          '/v2/publications/' +
            handle +
            '/posts?' +
            new URLSearchParams({
              [expand]: 'stats',
              status: 'confirmed',
              order_by: 'publish_date',
              direction: 'desc',
              limit: '50',
            }),
        );
      let rows = array(object(await page('expand[]')).data).map((row) => object(row));
      // The reference shows two ways to ask for counts. Try the other one once.
      if (rows.length && !rows.some((row) => row.stats))
        rows = array(object(await page('expand')).data).map((row) => object(row));
      return rows.flatMap((row) => {
        if (!row.publish_date) return [];
        const stats = row.stats ? object(row.stats) : {};
        const email = stats.email ? object(stats.email) : {};
        return [
          {
            key: plainId(row.id),
            url: link(row.web_url),
            title: letter(row.title || row.subject_line),
            format: 'issue',
            topic: '',
            published: seconds(row.publish_date),
            counts: known({ views: email.unique_opens, clicks: email.unique_clicks }),
          },
        ];
      });
    },
  },
  kit: {
    label: keyedLabels.kit!,
    guide:
      'In Kit open Settings, then Developer, and create a key with permission to view emails. Kit shares counts only on its Pro plan. Otherwise we read titles and dates.',
    full: false,
    key: /^[A-Za-z0-9_-]{16,200}$/,
    counts: ['views', 'clicks'],
    host: () => 'api.kit.com',
    headers: (key) => ({ 'X-Kit-Api-Key': key }),
    async accounts(get) {
      const { id, name } = object(object(await get('/v4/account')).account);
      return [{ handle: plainId(id), name: plainTitle(text(name)) }];
    },
    async audience(_handle, get) {
      return count(object(object(await get('/v4/account/growth_stats')).stats).subscribers);
    },
    async read(_handle, get, now) {
      const page = (path: string) =>
        get(path + query({ status: 'completed', sent_after: yearAgo(now), per_page: '200' }));
      let answer;
      try {
        answer = await page('/v4/broadcasts/stats');
      } catch (error) {
        if (!refused(error)) throw error;
        answer = await page('/v4/broadcasts');
      }
      return array(object(answer).broadcasts).flatMap((entry) => {
        const row = object(entry);
        if (!row.send_at) return [];
        const stats = row.stats ? object(row.stats) : {};
        return [
          {
            key: plainId(row.id),
            url: link(row.public_url),
            title: letter(row.subject),
            format: 'issue',
            topic: '',
            published: published(row.send_at),
            counts: known({ views: stats.emails_opened, clicks: stats.total_clicks }),
          },
        ];
      });
    },
  },
  mailchimp: {
    label: keyedLabels.mailchimp!,
    guide: 'In Mailchimp open Profile, then Extras, then API keys. Create a key only for this.',
    full: true,
    key: /^[a-f0-9]{32}-us[1-9]\d?$/,
    counts: ['views', 'clicks'],
    host: (key) => key.split('-')[1]! + '.api.mailchimp.com',
    headers: bearer,
    async accounts(get) {
      const row = object(await get('/3.0/?fields=account_id,account_name'));
      return [{ handle: plainId(row.account_id), name: plainTitle(text(row.account_name)) }];
    },
    async audience(_handle, get) {
      return count(object(await get('/3.0/?fields=total_subscribers')).total_subscribers);
    },
    async read(_handle, get, now) {
      const answer = object(
        await get(
          '/3.0/reports' +
            query({
              count: '200',
              since_send_time: yearAgo(now) + 'T00:00:00+00:00',
              fields:
                'reports.id,reports.subject_line,reports.campaign_title,reports.send_time,reports.opens.unique_opens,reports.clicks.unique_subscriber_clicks',
            }),
        ),
      );
      return array(answer.reports).flatMap((entry) => {
        const row = object(entry);
        if (!row.send_time) return [];
        return [
          {
            key: plainId(row.id),
            url: '',
            title: letter(row.subject_line || row.campaign_title),
            format: 'issue',
            topic: '',
            published: published(row.send_time),
            counts: known({
              views: row.opens ? object(row.opens).unique_opens : undefined,
              clicks: row.clicks ? object(row.clicks).unique_subscriber_clicks : undefined,
            }),
          },
        ];
      });
    },
  },
  brevo: {
    label: keyedLabels.brevo!,
    guide: 'In Brevo open Settings, then SMTP and API, then API keys. Create a key only for this.',
    full: true,
    key: /^xkeysib-[A-Za-z0-9-]{20,200}$/,
    counts: ['views', 'clicks'],
    host: () => 'api.brevo.com',
    headers: (key) => ({ 'api-key': key }),
    async accounts(get) {
      const row = object(await get('/v3/account'));
      return [
        {
          handle: 'account',
          name: plainTitle(typeof row.companyName === 'string' ? row.companyName : '', 'Brevo'),
        },
      ];
    },
    async read(_handle, get, now) {
      const answer = object(
        await get(
          '/v3/emailCampaigns' +
            query({
              status: 'sent',
              statistics: 'globalStats',
              excludeHtmlContent: 'true',
              limit: '50',
              sort: 'desc',
            }),
        ),
      );
      // Brevo counts only the last six months of events. Older totals would shrink.
      const counted = addDays(dateInZone(now), -150);
      return array(answer.campaigns ?? []).flatMap((entry) => {
        const row = object(entry);
        if (!row.sentDate) return [];
        const sent = published(row.sentDate);
        const all = row.statistics ? object(row.statistics) : {};
        const stats = all.globalStats && sent >= counted ? object(all.globalStats) : {};
        return [
          {
            key: plainId(row.id),
            url: '',
            title: letter(row.subject || row.name),
            format: 'issue',
            topic: '',
            published: sent,
            counts: known({ views: stats.uniqueViews, clicks: stats.uniqueClicks }),
          },
        ];
      });
    },
  },
  mailerlite: {
    label: keyedLabels.mailerlite!,
    guide: 'In MailerLite open Integrations, then MailerLite API, and generate a token.',
    full: true,
    key: /^[A-Za-z0-9._-]{20,1600}$/,
    counts: ['views', 'clicks'],
    host: () => 'connect.mailerlite.com',
    headers: bearer,
    async accounts(get) {
      // There is no account name to read, so prove the key on the list we need.
      array(object(await get('/api/campaigns?filter[status]=sent&limit=1')).data);
      return [{ handle: 'account', name: 'MailerLite' }];
    },
    async read(_handle, get, now) {
      const answer = object(
        await get(
          '/api/campaigns' +
            query({ 'filter[status]': 'sent', 'filter[date_from]': yearAgo(now), limit: '100' }),
        ),
      );
      return array(answer.data).flatMap((entry) => {
        const row = object(entry);
        if (!row.finished_at) return [];
        const mails = Array.isArray(row.emails) ? row.emails : [];
        const stats = row.stats ? object(row.stats) : {};
        return [
          {
            key: plainId(row.id),
            url: '',
            title: letter((mails.length ? object(mails[0]).subject : '') || row.name),
            format: 'issue',
            topic: '',
            published: published(text(row.finished_at).slice(0, 10)),
            counts: known({ views: stats.unique_opens_count, clicks: stats.unique_clicks_count }),
          },
        ];
      });
    },
  },
  buzzsprout: {
    label: keyedLabels.buzzsprout!,
    guide: 'In Buzzsprout open your profile, then API, and copy the token.',
    full: true,
    key: /^[A-Za-z0-9]{16,100}$/,
    counts: ['views'],
    host: () => 'www.buzzsprout.com',
    headers: (key) => ({ Authorization: 'Token token=' + key }),
    async accounts(get) {
      return array(await get('/api/podcasts')).map((entry) => {
        const row = object(entry);
        return { handle: plainId(row.id), name: plainTitle(text(row.title)) };
      });
    },
    async read(handle, get) {
      return array(await get('/api/' + handle + '/episodes')).flatMap((entry) => {
        const row = object(entry);
        if (!row.published_at || row.private === true) return [];
        return [
          {
            key: plainId(row.id),
            // The audio address without its extension is the episode's own page.
            url: typeof row.audio_url === 'string' ? link(row.audio_url.replace(/\.mp3$/, '')) : '',
            title: plainTitle(text(row.title)),
            format: 'episode',
            topic: '',
            published: published(row.published_at),
            counts: known({ views: row.total_downloads }),
          },
        ];
      });
    },
  },
  transistor: {
    label: keyedLabels.transistor!,
    guide: 'In Transistor open Account and copy the API key.',
    full: true,
    key: /^[A-Za-z0-9_-]{16,100}$/,
    counts: ['views'],
    host: () => 'api.transistor.fm',
    headers: (key) => ({ 'x-api-key': key }),
    async accounts(get) {
      return array(object(await get('/v1/shows')).data).map((entry) => {
        const row = object(entry);
        return { handle: plainId(row.id), name: plainTitle(text(object(row.attributes).title)) };
      });
    },
    async read(handle, get, now) {
      const today = dateInZone(now),
        from = yearAgo(now);
      const spoken = (date: string) => date.split('-').reverse().join('-');
      const episodes = array(
        object(
          await get(
            '/v1/episodes' + query({ show_id: handle, order: 'desc', 'pagination[per]': '50' }),
          ),
        ).data,
      ).map((entry) => object(entry));
      const answer = object(
        await get(
          '/v1/analytics/' +
            handle +
            '/episodes' +
            query({ start_date: spoken(from), end_date: spoken(today) }),
        ),
      );
      const totals = new Map<string, number>();
      for (const entry of array(object(object(answer.data).attributes).episodes)) {
        const row = object(entry);
        totals.set(
          plainId(row.id),
          array(row.downloads).reduce((sum: number, d) => sum + count(object(d).downloads), 0),
        );
      }
      return episodes.flatMap((row) => {
        const id = plainId(row.id),
          about = object(row.attributes);
        if (!about.published_at || (about.status && about.status !== 'published')) return [];
        const date = published(about.published_at);
        return [
          {
            key: id,
            url: link(about.share_url),
            title: plainTitle(text(about.title)),
            format: 'episode',
            topic: '',
            published: date,
            // An older episode has downloads before this window.
            counts: known({ views: date > from ? totals.get(id) : undefined }),
          },
        ];
      });
    },
  },
  buttondown: {
    label: keyedLabels.buttondown!,
    guide:
      'In Buttondown open API, then Keys, and create a key with Emails set to Read and everything else off. Turn on opens and clicks in Settings, Email.',
    full: false,
    key: /^[A-Za-z0-9-]{20,100}$/,
    counts: ['views', 'clicks'],
    host: () => 'api.buttondown.com',
    headers: (key) => ({ Authorization: 'Token ' + key }),
    async accounts(get) {
      const row = object(await get('/v1/accounts/me'));
      const name = typeof row.username === 'string' ? row.username : '';
      return [{ handle: 'account', name: plainTitle(name, 'Buttondown') }];
    },
    async read(_handle, get, now) {
      const answer = object(
        await get(
          '/v1/emails' +
            query({
              status: 'sent',
              ordering: '-publish_date',
              publish_date__start: yearAgo(now),
              excluded_fields: 'body',
            }),
        ),
      );
      const sent = array(answer.results)
        .map((entry) => object(entry))
        .filter((row) => row.publish_date);
      const posts: Post[] = [];
      for (const [place, row] of sent.entries()) {
        const id = plainId(row.id);
        // Keys keep the API version they were made with. Newer ones leave the counts out of
        // the list, so ask for the latest letters one by one. Those are still moving.
        const stats = row.analytics
          ? object(row.analytics)
          : place < 25
            ? object(await get('/v1/emails/' + id + '/analytics'))
            : {};
        // Without tracking every email reports zero opens and zero clicks.
        const tracked = Number(stats.opens) > 0 || Number(stats.clicks) > 0;
        posts.push({
          key: id,
          url: link(row.absolute_url),
          title: letter(row.subject),
          format: 'issue',
          topic: '',
          published: published(row.publish_date),
          counts: tracked ? known({ views: stats.opens, clicks: stats.clicks }) : {},
        });
      }
      return posts;
    },
  },
  emailoctopus: {
    label: keyedLabels.emailoctopus!,
    guide: 'In EmailOctopus open Settings, then API keys, and create one only for this.',
    full: true,
    key: /^[A-Za-z0-9_-]{20,200}$/,
    counts: ['views', 'clicks'],
    host: () => 'api.emailoctopus.com',
    headers: bearer,
    async accounts(get) {
      // There is no account name to read, so prove the key on the list we need.
      array(object(await get('/campaigns?limit=1')).data);
      return [{ handle: 'account', name: 'EmailOctopus' }];
    },
    async read(_handle, get, now) {
      const from = yearAgo(now);
      const sent = array(object(await get('/campaigns?limit=100')).data)
        .map((entry) => object(entry))
        .filter((row) => row.status === 'sent' && row.sent_at)
        .map((row) => ({ row, date: published(row.sent_at) }))
        .filter(({ date }) => date >= from)
        .sort((a, b) => b.date.localeCompare(a.date))
        // Each count is a request of its own. The latest letters are the ones still moving.
        .slice(0, 25);
      const posts: Post[] = [];
      for (const { row, date } of sent) {
        const id = plainId(row.id);
        const stats = object(await get('/campaigns/' + id + '/reports/summary'));
        posts.push({
          key: id,
          url: '',
          title: letter(row.subject || row.name),
          format: 'issue',
          topic: '',
          published: date,
          counts: known({
            views: stats.opened ? object(stats.opened).unique : undefined,
            clicks: stats.clicked ? object(stats.clicked).unique : undefined,
          }),
        });
      }
      return posts;
    },
  },
  getresponse: {
    label: keyedLabels.getresponse!,
    guide: 'In GetResponse open Tools, then Integrations and API, then API, and generate a key.',
    full: true,
    key: /^[A-Za-z0-9]{20,100}$/,
    counts: ['views', 'clicks'],
    host: () => 'api.getresponse.com',
    headers: (key) => ({ 'X-Auth-Token': 'api-key ' + key }),
    async accounts(get) {
      const row = object(await get('/v3/accounts?fields=accountId,companyName'));
      const name = typeof row.companyName === 'string' ? row.companyName : '';
      return [{ handle: plainId(row.accountId), name: plainTitle(name, 'GetResponse') }];
    },
    async read(_handle, get, now) {
      const rows = array(
        await get(
          '/v3/newsletters' +
            query({
              'query[type]': 'broadcast',
              'query[sendOn][from]': yearAgo(now),
              'sort[sendOn]': 'DESC',
              fields: 'newsletterId,subject,name,sendOn,sendMetrics',
              perPage: '50',
            }),
        ),
      )
        .map((entry) => object(entry))
        .filter(
          (row) => row.sendOn && row.sendMetrics && object(row.sendMetrics).status === 'finished',
        );
      const posts: Post[] = [];
      // Totals over several newsletters come as one sum, so ask for each. Five at a time.
      for (let at = 0; at < Math.min(rows.length, 25); at += 5)
        posts.push(
          ...(await Promise.all(
            rows.slice(at, Math.min(at + 5, 25)).map(async (row) => {
              const id = plainId(row.newsletterId);
              const [entry] = array(
                await get('/v3/newsletters/' + id + '/statistics?query%5BgroupBy%5D=total'),
              );
              const stats = entry ? object(entry) : {};
              return {
                key: id,
                url: '',
                title: letter(row.subject || row.name),
                format: 'issue',
                topic: '',
                published: published(row.sendOn),
                counts: known({
                  // Counts without the mail programs that open every letter by themselves.
                  views: stats.uniqueHumanOpened ?? stats.uniqueOpened,
                  clicks: stats.uniqueHumanClicked ?? stats.uniqueClicked,
                }),
              };
            }),
          )),
        );
      return posts;
    },
  },
} satisfies Record<string, KeyedPlatform>;
export type KeyedId = keyof typeof keyedPlatforms;
export const keyedIds = Object.keys(keyedPlatforms) as KeyedId[];
export const isKeyed = (value: string): value is KeyedId => Object.hasOwn(keyedPlatforms, value);

function reader(platform: KeyedId, key: string, fetcher?: Fetcher): Get {
  const service: KeyedPlatform = keyedPlatforms[platform];
  invariant(service.key.test(key), 'Check the key.');
  const host = service.host(key);
  const get = contentTransport(fetcher, {
    host,
    headers: service.headers(key),
    label: service.label,
  });
  return async (path) => {
    invariant(path.startsWith('/'), 'Unexpected path.');
    return json(await get('https://' + host + path));
  };
}
/** Proves the key and returns what it opens. */
export async function keyedAccounts(platform: KeyedId, key: string, fetcher?: Fetcher) {
  if (!keyedPlatforms[platform].key.test(key))
    throw new RiscontroError(
      'CONFIG',
      'This does not look like a ' + keyedPlatforms[platform].label + ' key.',
    );
  const service: KeyedPlatform = keyedPlatforms[platform];
  const accounts = await service.accounts(reader(platform, key, fetcher));
  if (!accounts.length)
    throw new RiscontroError('NOT_FOUND', service.label + ' has no publication for this key.');
  return accounts.slice(0, 5);
}
export function keyedAudience(platform: KeyedId, handle: string, key: string, fetcher?: Fetcher) {
  const service: KeyedPlatform = keyedPlatforms[platform];
  return service.audience?.(plainId(handle), reader(platform, key, fetcher));
}
export async function readKeyed(
  platform: KeyedId,
  handle: string,
  key: string,
  now: Date,
  fetcher?: Fetcher,
) {
  const service: KeyedPlatform = keyedPlatforms[platform];
  const posts = await service.read(plainId(handle), reader(platform, key, fetcher), now);
  return posts.sort((a, b) => b.published.localeCompare(a.published)).slice(0, 200);
}
