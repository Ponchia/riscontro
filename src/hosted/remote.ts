import { invariant, RiscontroError } from '../errors.js';
import { retryAfterSeconds } from '../retry-after.js';
import type { Fetcher } from '../http.js';

// Caller builds the path from fixed routes and validated identifiers.
// No caller accepts a URL from a browser, redirect or upstream response.
const origins = new Set([
  'oauth2.googleapis.com',
  'www.googleapis.com',
  'analyticsdata.googleapis.com',
  'analyticsadmin.googleapis.com',
  'api.github.com',
  'api.deps.dev',
  'api.linkedin.com',
  'api.stripe.com',
  'hooks.slack.com',
  'api.cal.com',
  'api.calendly.com',
  'api.typeform.com',
  'api.tally.so',
  'api.gumroad.com',
  'acuityscheduling.com',
  'api.jotform.com',
  'eu-api.jotform.com',
  'api.fillout.com',
  'eu-api.fillout.com',
  'api.hubapi.com',
  'www.eventbriteapi.com',
  'api.polar.sh',
  'api.savvycal.com',
  'tidycal.com',
  'public-api.luma.com',
  'developers.teachable.com',
  'api.opencollective.com',
  'api.paddle.com',
]);
export async function remote(
  fetcher: Fetcher | undefined,
  url: string,
  init: RequestInit = {},
  plain = false,
) {
  const u = new URL(url);
  invariant(
    u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      !u.hash &&
      (origins.has(u.hostname) || /^us[1-9]\d?\.api\.mailchimp\.com$/.test(u.hostname)),
    'Unapproved source.',
  );
  const response = await (fetcher ?? fetch)(url, {
    ...init,
    redirect: 'manual',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new RiscontroError(
      'UNAVAILABLE',
      'Check source access.',
      true,
      retryAfterSeconds(response.headers, Date.now(), u.hostname === 'api.github.com'),
    );
  }
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader)
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 768 * 1024) {
        await reader.cancel();
        throw new RiscontroError('ROW_LIMIT', 'Narrow the report.');
      }
      chunks.push(value);
    }
  const text = Buffer.concat(chunks).toString('utf8');
  if (plain) return text;
  return JSON.parse(text) as unknown;
}
export function form(values: Record<string, string>, headers: Record<string, string> = {}) {
  return {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(values),
  };
}
export function post(data: unknown, token?: string) {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(data),
  };
}
