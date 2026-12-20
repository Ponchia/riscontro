import { RiscontroError } from './errors.js';
import { retryAfterSeconds } from './retry-after.js';
import type { PublicReadJob } from './public-reads.js';
export type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
const ORIGINS = new Set([
  'https://mastodon.social',
  'https://dev.to',
  'https://api.stackexchange.com',
  'https://public.api.bsky.app',
  'https://hn.algolia.com',
  'https://api.github.com',
  'https://api.npmjs.org',
  'https://pypistats.org',
  'https://artifacthub.io',
  'https://hub.docker.com',
  'https://registry.npmjs.org',
  'https://api.cloudflare.com',
  'https://www.googleapis.com',
  'https://oauth2.googleapis.com',
  'https://searchconsole.googleapis.com',
  'https://plausible.io',
  'https://api.umami.is',
  'https://ssl.bing.com',
  'https://www.bing.com',
]);
/** Report only fixed, operator-actionable transport categories. Never persist upstream
 * exception messages: runtime exceptions may contain URLs or credentials. */
function transportFailureCategory(error: unknown): string {
  if (!(error instanceof Error)) return 'non-error';
  if (error.name === 'TimeoutError') return 'timeout';
  if (error.name === 'AbortError') return 'aborted';
  if (error.message === 'Network connection lost' || error.message === 'Network connection lost.')
    return 'connection-lost';
  if (error.name === 'TypeError') return 'type-error';
  if (error.name === 'RangeError') return 'range-error';
  return 'other';
}
export class HttpClient {
  requests = 0;
  constructor(
    // Workerd requires native fetch to be called without an unrelated receiver.
    // Calling a stored fetch as this.fetcher() otherwise throws "Illegal invocation".
    private readonly fetcher: Fetcher = (input, init) => fetch(input, init),
    private readonly timeoutMs = 20000,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
    private readonly maximumBytes = 8 * 1024 * 1024,
    private readonly maximumRequests = 120,
    private readonly retryRateLimits = true,
    private readonly beforeRequest?: () => void,
    private readonly publicReads?: PublicReadJob,
  ) {}
  /** A pinned adapter shares the same per-job response limit as fixed-origin fetch. */
  get maximumResponseBytes(): number {
    return this.maximumBytes;
  }
  /** Check before reading a credential for an exchange that cannot be admitted. */
  assertRequestBudget(): void {
    if (this.requests >= this.maximumRequests)
      throw new RiscontroError(
        'ROW_LIMIT',
        'Per-job request budget exhausted. Narrow the collection window.',
      );
  }
  /** Reserve one attempt, retaining the fixed-origin request counter semantics. */
  reserveRequest(): void {
    this.assertRequestBudget();
    this.beforeRequest?.();
    this.requests++;
  }
  async json(url: string, init: RequestInit = {}): Promise<unknown> {
    const target = new URL(url);
    if (!ORIGINS.has(target.origin) || target.username || target.password)
      throw new RiscontroError('CONFIG', 'Provider request origin is not permitted.');
    if (target.hostname === 'mastodon.social') {
      if (
        !/^\/api\/v1\/timelines\/tag\/[a-z][a-z0-9_]{0,47}$/.test(target.pathname) ||
        target.search !== '?local=true&limit=40' ||
        target.hash ||
        Object.keys(init).length
      )
        throw new RiscontroError(
          'CONFIG',
          'Only bounded anonymous local Mastodon hashtag requests are permitted.',
        );
      init = { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer' };
    }
    if (target.hostname === 'dev.to' || target.hostname === 'api.stackexchange.com') {
      const stack = target.hostname === 'api.stackexchange.com';
      const params = target.searchParams;
      const fixed = stack
        ? target.pathname === '/2.3/questions' &&
          params.size === 5 &&
          params.get('site') === 'stackoverflow' &&
          params.get('order') === 'desc' &&
          params.get('sort') === 'activity' &&
          params.get('pagesize') === '50' &&
          /^[a-z0-9.+#][a-z0-9.+#-]{0,34}$/.test(params.get('tagged') ?? '')
        : target.pathname === '/api/articles' &&
          params.size === 2 &&
          params.get('per_page') === '50' &&
          /^[a-z0-9]{1,30}$/.test(params.get('tag') ?? '');
      if (!fixed || target.hash || Object.keys(init).length)
        throw new RiscontroError(
          'CONFIG',
          'Only bounded anonymous developer community queries are permitted.',
        );
      init = {
        method: 'GET',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: {
          Accept: stack ? 'application/json' : 'application/vnd.forem.api-v1+json',
          'User-Agent': 'Riscontro (+https://github.com/Ponchia/riscontro)',
        },
      };
    }
    if (target.hostname === 'public.api.bsky.app' || target.hostname === 'hn.algolia.com') {
      const params = target.searchParams;
      const blue = target.hostname === 'public.api.bsky.app';
      const endpoint = blue ? '/xrpc/app.bsky.feed.searchPosts' : '/api/v1/search_by_date';
      const query = params.get(blue ? 'q' : 'query');
      const allowed = blue
        ? ['q', 'mentions', 'sort', 'limit']
        : ['query', 'tags', 'restrictSearchableAttributes', 'hitsPerPage'];
      const fixed = blue
        ? params.get('sort') === 'latest' &&
          params.get('limit') === '50' &&
          (!params.has('mentions') || /^did:plc:[a-z2-7]{24}$/.test(params.get('mentions')!))
        : params.get('tags') === 'story' &&
          params.get('restrictSearchableAttributes') === 'url' &&
          params.get('hitsPerPage') === '50';
      if (
        target.pathname !== endpoint ||
        target.hash ||
        !fixed ||
        !query ||
        !/^[a-zA-Z0-9._@#*/-]{1,300}$/.test(query) ||
        [...params.keys()].some(
          (key) => !allowed.includes(key) || params.getAll(key).length !== 1,
        ) ||
        Object.keys(init).length
      )
        throw new RiscontroError(
          'CONFIG',
          'Only bounded anonymous public discussion searches are permitted.',
        );
      init = { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer' };
    }
    if (['pypistats.org', 'hub.docker.com', 'artifacthub.io'].includes(target.hostname)) {
      const read =
        target.hostname === 'pypistats.org'
          ? /^\/api\/packages\/[a-z0-9]+(?:-[a-z0-9]+)*\/overall$/.test(target.pathname) &&
            target.search === '?mirrors=false'
          : target.hostname === 'artifacthub.io'
            ? /^\/api\/v1\/packages\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/(?:views|stars)$/.test(
                target.pathname,
              ) && !target.search
            : /^\/v2\/namespaces\/[a-z0-9]+(?:[._-][a-z0-9]+)*\/repositories\/[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(
                target.pathname,
              ) && !target.search;
      if (
        !read ||
        target.hash ||
        (init.method ?? 'GET') !== 'GET' ||
        init.headers ||
        init.body ||
        init.credentials
      )
        throw new RiscontroError(
          'CONFIG',
          'Only anonymous public registry statistics reads are permitted.',
        );
      init = { ...init, credentials: 'omit' };
    }
    if (
      target.origin === 'https://searchconsole.googleapis.com' &&
      (target.pathname !== '/v1/urlInspection/index:inspect' ||
        target.search ||
        target.hash ||
        init.method !== 'POST')
    )
      throw new RiscontroError(
        'CONFIG',
        'Only the read-only URL inspection endpoint is permitted.',
      );
    if (
      target.origin === 'https://plausible.io' &&
      (target.pathname !== '/api/v2/query' ||
        target.search ||
        target.hash ||
        init.method !== 'POST')
    )
      throw new RiscontroError(
        'CONFIG',
        'Only the read-only Plausible statistics query is permitted.',
      );
    if (
      target.origin === 'https://api.umami.is' &&
      (!/^\/v1\/websites\/[A-Za-z0-9_-]+\/pageviews$/.test(target.pathname) ||
        target.hash ||
        (init.method !== undefined && init.method !== 'GET') ||
        [...target.searchParams.keys()].some(
          (key) => !['startAt', 'endAt', 'timezone', 'unit'].includes(key),
        ))
    )
      throw new RiscontroError(
        'CONFIG',
        'Only the read-only Umami website pageviews endpoint is permitted.',
      );
    if (['https://ssl.bing.com', 'https://www.bing.com'].includes(target.origin)) {
      const oauth =
        target.origin === 'https://www.bing.com' &&
        target.pathname === '/webmasters/oauth/token' &&
        init.method === 'POST' &&
        !target.search &&
        !target.hash;
      const stats =
        /^\/webmaster\/api\.svc\/json\/(?:GetRankAndTrafficStats|GetPageStats|GetQueryStats|GetCrawlStats)$/.test(
          target.pathname,
        ) &&
        (init.method === undefined || init.method === 'GET') &&
        !target.hash &&
        [...target.searchParams.keys()].every((key) => ['siteUrl', 'apikey'].includes(key)) &&
        target.searchParams.getAll('siteUrl').length === 1 &&
        target.searchParams.getAll('apikey').length <= 1;
      if (!oauth && !stats)
        throw new RiscontroError(
          'CONFIG',
          'Only fixed Bing statistics reads and token refresh are permitted.',
        );
    }
    const saved = this.publicReads?.replay(url, init);
    if (saved) {
      if (saved.byteLength > this.maximumBytes)
        throw new RiscontroError('ROW_LIMIT', 'Provider response exceeds the byte budget.');
      return JSON.parse(new TextDecoder().decode(saved)) as unknown;
    }
    const failures: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      this.reserveRequest();
      let response: Response;
      try {
        response = await this.fetcher(url, {
          ...init,
          // Workers supports manual/follow, not the Fetch-standard error mode.
          // Never follow provider redirects: credentials must stay on the pinned origin.
          redirect: 'manual',
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        failures.push(transportFailureCategory(error));
        if (attempt < 2) {
          await this.sleep(100 * 2 ** attempt);
          continue;
        }
        throw new RiscontroError(
          'NETWORK',
          `Provider fetch failed (${failures.join(', ')}). No upstream error content retained.`,
          true,
        );
      }
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        // Do not store the upstream Location header or response body.
        throw new RiscontroError(
          'REDIRECT',
          'Provider redirect refused. Verify the provider endpoint.',
        );
      }
      // Normalize guidance once. Numeric coercion would accept non-HTTP values
      // such as hexadecimal/exponents and lose valid HTTP dates or unbounded waits.
      const githubQuota = target.origin === 'https://api.github.com';
      const stated = retryAfterSeconds(response.headers, Date.now(), githubQuota);
      const retryableStatus = [429, 500, 502, 503, 504].includes(response.status);
      // GitHub also reports exhausted primary/secondary quotas as HTTP 403.
      // Distinguish that documented case from a real missing permission. Do
      // not retain response content or retry a known rate limit in this job.
      if (
        githubQuota &&
        [403, 429].includes(response.status) &&
        (response.headers.get('x-ratelimit-remaining')?.trim() === '0' || stated !== undefined)
      ) {
        await response.body?.cancel();
        throw new RiscontroError(
          'RATE_LIMIT',
          'GitHub quota is exhausted. Retry in a later collection run.',
          true,
          stated,
        );
      }
      if (response.status === 429 && !this.retryRateLimits) {
        await response.body?.cancel();
        throw new RiscontroError(
          'RATE_LIMIT',
          'Provider quota requires a later collection run.',
          true,
          stated,
        );
      }
      // Long waits (including the parser's unbounded sentinel) belong to the
      // scheduler. Preserve a final-attempt wait too: retry exhaustion does not
      // revoke the provider's guidance, including on a 503 response.
      if (retryableStatus && stated !== undefined && (stated > 10 || attempt === 2)) {
        await response.body?.cancel();
        throw new RiscontroError(
          'RATE_LIMIT',
          'Provider rate limit requires a later collection run.',
          true,
          stated,
        );
      }
      if (retryableStatus && attempt < 2) {
        await response.body?.cancel();
        await this.sleep(stated === undefined ? 200 * 2 ** attempt : stated * 1000);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 401)
          throw new RiscontroError('AUTH', 'Provider credentials were rejected.');
        if (response.status === 403)
          throw new RiscontroError(
            'PERMISSION',
            'Provider denied this dataset. Verify account and least-privilege permissions.',
          );
        if (response.status === 429)
          throw new RiscontroError('RATE_LIMIT', 'Provider rate limit exceeded.', true, stated);
        if (response.status === 404)
          throw new RiscontroError('NOT_FOUND', 'Provider resource or dataset is unavailable.');
        throw new RiscontroError('UNAVAILABLE', `Provider returned HTTP ${response.status}.`);
      }
      const length = Number(response.headers.get('content-length'));
      if (Number.isFinite(length) && length > this.maximumBytes) {
        await response.body?.cancel();
        throw new RiscontroError('ROW_LIMIT', 'Provider response exceeds the byte budget.');
      }
      const reader = response.body?.getReader();
      if (!reader) throw new RiscontroError('SCHEMA', 'Provider returned no JSON body.');
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > this.maximumBytes) {
            await reader.cancel();
            throw new RiscontroError('ROW_LIMIT', 'Provider response exceeds the byte budget.');
          }
          chunks.push(value);
        }
      } catch (error) {
        if (error instanceof RiscontroError) throw error;
        throw new RiscontroError('NETWORK', 'Provider response stream failed.', true);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      try {
        const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
        this.publicReads?.record(url, init, response, bytes);
        return parsed;
      } catch {
        throw new RiscontroError('SCHEMA', 'Provider returned malformed JSON.');
      }
    }
    throw new RiscontroError('NETWORK', 'Provider retry budget exhausted.', true);
  }
}
