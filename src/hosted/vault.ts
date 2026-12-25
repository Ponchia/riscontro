import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import * as z from 'zod/mini';
import type { Accounts, Owner } from './accounts.js';
import type { Fetcher } from '../http.js';
import { parseConfig } from '../config.js';
import { RiscontroError, invariant } from '../errors.js';
import { addDays, dateInZone } from '../time.js';
import { accountName, toolsSchema, type Tools } from './settings.js';
import { analytics, channels } from './providers.js';
import { isOutcomeSource, outcomes } from './outcomes.js';
import { isPaymentSource, payhipSignature } from './payments.js';

const digest = (value: string) => createHash('sha256').update(value).digest();
const vaultKey = (users: Accounts) => users.services.vaultKey ?? users.services.google?.vaultKey;
export const canStore = (users: Accounts) => !!vaultKey(users);

/** The owner and source are authenticated data. A copied row cannot open elsewhere. */
export function seal(users: Accounts, bound: string, value: string) {
  const key = vaultKey(users);
  invariant(key, 'Private key storage is not configured.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', digest(key), iv);
  cipher.setAAD(Buffer.from(bound));
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}
export function unseal(users: Accounts, bound: string, value: string) {
  const key = vaultKey(users);
  if (!key) return;
  try {
    const blob = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', digest(key), blob.subarray(0, 12));
    decipher.setAuthTag(blob.subarray(12, 28));
    decipher.setAAD(Buffer.from(bound));
    return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return;
  }
}

const key = z.string().check(z.minLength(8), z.maxLength(400), z.regex(/^[\x21-\x7e]+$/));
const region = z.enum(['us', 'eu']);
/** Services that do not document the form of their keys. */
const token = z.string().check(z.regex(/^[\x21-\x7e]{16,2000}$/));
const restricted = z.string().check(z.regex(/^rk_(?:live|test)_[A-Za-z0-9]{10,240}$/));
const forms = {
  plausible: z.strictObject({
    key,
    timezone: z.string().check(z.maxLength(64), z.regex(/^[A-Za-z0-9_+/-]+$/)),
    goal: z.optional(z.string().check(z.maxLength(80))),
  }),
  umami: z.strictObject({
    key,
    website: z.string().check(z.maxLength(128), z.regex(/^[A-Za-z0-9_-]+$/)),
  }),
  // A restricted key can be limited to reading one kind of record.
  stripe: z.strictObject({ key: restricted }),
  stripelinks: z.strictObject({ key: restricted }),
  paddle: z.strictObject({ key: token }),
  mailchimp: z.strictObject({
    key: z.string().check(z.regex(/^[a-f0-9]{32}-us[1-9]\d?$/)),
    campaign: z.string().check(z.regex(/^[a-zA-Z0-9]{1,40}$/)),
  }),
  calcom: z.strictObject({ key: z.string().check(z.regex(/^cal_[A-Za-z0-9_]{16,200}$/)) }),
  calendly: z.strictObject({ key: z.string().check(z.regex(/^[A-Za-z0-9._-]{40,2000}$/)) }),
  gumroad: z.strictObject({ key: z.string().check(z.regex(/^[A-Za-z0-9_-]{20,200}$/)) }),
  typeform: z.strictObject({
    key: z.string().check(z.regex(/^tfp_[A-Za-z0-9_-]{20,200}$/)),
    form: z.string().check(z.maxLength(300)),
  }),
  tally: z.strictObject({
    key: z.string().check(z.regex(/^tly-[A-Za-z0-9_-]{8,200}$/)),
    form: z.string().check(z.maxLength(300)),
  }),
  jotform: z.strictObject({
    key: z.string().check(z.regex(/^[A-Za-z0-9]{20,100}$/)),
    form: z.string().check(z.maxLength(300)),
    region,
  }),
  fillout: z.strictObject({
    key: z.string().check(z.regex(/^[A-Za-z0-9_-]{20,300}$/)),
    form: z.string().check(z.maxLength(300)),
    region,
  }),
  acuity: z.strictObject({
    key: z.string().check(z.regex(/^[A-Za-z0-9]{16,100}$/)),
    user: z.string().check(z.regex(/^\d{1,12}$/)),
  }),
  hubspot: z.strictObject({
    key: z.string().check(z.regex(/^pat-[a-z]{2,4}\d{0,2}-[A-Za-z0-9-]{20,100}$/)),
  }),
  eventbrite: z.strictObject({ key: z.string().check(z.regex(/^[A-Z0-9]{16,40}$/)) }),
  polar: z.strictObject({ key: z.string().check(z.regex(/^polar_oat_[A-Za-z0-9_-]{16,200}$/)) }),
  savvycal: z.strictObject({ key: token }),
  tidycal: z.strictObject({ key: token }),
  luma: z.strictObject({ key: token }),
  teachable: z.strictObject({ key: token }),
  opencollective: z.strictObject({ page: z.string().check(z.maxLength(300)) }),
  kofi: z.strictObject({ key: z.string().check(z.regex(/^[A-Za-z0-9-]{20,80}$/)) }),
  buymeacoffee: z.strictObject({ key: token }),
  payhip: z.strictObject({ key: token }),
  slack: z.strictObject({
    key: z
      .string()
      .check(
        z.regex(
          /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/,
        ),
      ),
  }),
};
type Source = keyof typeof forms;
export const ownKeys = Object.keys(forms) as Source[];
const plainKeys = {
  calcom: 1,
  calendly: 1,
  gumroad: 1,
  hubspot: 1,
  eventbrite: 1,
  polar: 1,
  savvycal: 1,
  tidycal: 1,
  luma: 1,
  teachable: 1,
  stripelinks: 1,
  paddle: 1,
  kofi: 1,
  buymeacoffee: 1,
};
const needsSite = (source: string) => source === 'plausible' || source === 'umami';

export function grantFor(source: Source, input: unknown, host: string | null): Partial<Tools> {
  const parsed = forms[source].safeParse(input);
  if (!parsed.success)
    throw new RiscontroError(
      'CONFIG',
      source === 'stripe' || source === 'stripelinks'
        ? 'Use a restricted Stripe key that starts with rk_. Full secret keys are refused.'
        : 'Check the key and the other fields for this source.',
    );
  const value = parsed.data as Record<string, string | undefined>;
  if (source === 'stripe') return { stripe: value.key };
  if (source === 'slack') return { slack: value.key };
  if (source === 'opencollective') {
    const page = value.page!.trim().toLowerCase();
    const name = accountName.safeParse(
      /^https:\/\/(?:www\.)?opencollective\.com\/([^/?#]+)/.exec(page)?.[1] ?? page,
    );
    if (!name.success) throw new RiscontroError('CONFIG', 'Copy the address of the public page.');
    return { opencollective: name.data };
  }
  if (Object.hasOwn(plainKeys, source)) return { [source]: value.key };
  if (source === 'payhip') return { payhip: payhipSignature(value.key!) };
  if (source === 'acuity') return { acuity: { key: value.key!, user: value.user! } };
  if (['typeform', 'tally', 'jotform', 'fillout'].includes(source)) {
    // People copy the form's address. Its last part is the ID.
    const form =
      /\/(?:to|r|t|forms?)\/([A-Za-z0-9]{4,40})(?:[/?#]|$)/.exec(value.form!)?.[1] ??
      /^https:\/\/(?:[a-z]+\.)?jotform\.com\/(\d{8,20})(?:[/?#]|$)/.exec(value.form!.trim())?.[1] ??
      /^[A-Za-z0-9]{4,40}$/.exec(value.form!.trim())?.[0];
    if (!form) throw new RiscontroError('CONFIG', 'Copy the form link or its ID.');
    return {
      [source]: { key: value.key!, form, ...(value.region ? { region: value.region } : {}) },
    };
  }
  if (source === 'mailchimp')
    return {
      mailchimp: {
        key: value.key!,
        region: value.key!.split('-')[1]!,
        campaign: value.campaign!,
      },
    };
  if (!host)
    throw new RiscontroError('CONFIG', 'Open the workspace of the website this key belongs to.');
  const resource =
    source === 'plausible'
      ? { siteId: host, timezone: value.timezone }
      : { websiteId: value.website };
  const config = {
    version: 1,
    connections: [{ id: 'analytics', provider: source, tokenEnv: 'OWNER_KEY' }],
    resources: [{ id: 'site', provider: source, connection: 'analytics', ...resource }],
    projects: [
      {
        id: 'website',
        label: host,
        resources: [{ resource: 'site' }],
        websites: [{ id: 'site', hostname: host, sources: ['site'] }],
      },
    ],
  };
  parseConfig(config);
  return {
    analytics: [{ config, token: value.key!, ...(value.goal ? { goal: value.goal } : {}) }],
  };
}

/** Read once with the new key before keeping it. Nothing is stored if the provider refuses. */
export async function saveKey(
  users: Accounts,
  owner: Owner,
  source: string,
  input: unknown,
  now: Date,
  fetcher?: Fetcher,
) {
  invariant(Object.hasOwn(forms, source), 'Choose a supported source.');
  if (!canStore(users))
    throw new RiscontroError('CONFIG', 'Your operator has not enabled private key storage.');
  if (!users.spend(owner.id, 'ownKey', +now, 12))
    throw new RiscontroError('CONFIG', 'Too many attempts today. Try again tomorrow.');
  const grant = grantFor(source as Source, input, owner.host);
  const yesterday = addDays(dateInZone(now), -1);
  try {
    if (grant.analytics)
      await analytics(
        grant.analytics[0]!,
        owner.host!,
        { from: yesterday, to: yesterday },
        now,
        fetcher,
      );
    else if (isOutcomeSource(source)) await outcomes(source, grant as Tools, now, fetcher);
    else if (source !== 'slack' && !isPaymentSource(source))
      await channels(source, grant as Tools, now, fetcher);
  } catch (error) {
    if (error instanceof RiscontroError && error.message === 'Financial report truncated.')
      throw new RiscontroError(
        'ROW_LIMIT',
        'Stripe works, but this account has more than 100 payments in 14 days. That is not supported yet.',
      );
    throw new RiscontroError(
      'CONFIG',
      'The provider did not accept this key or website. Nothing was saved.',
    );
  }
  invariant(users.active(owner.id), 'Sign in again.');
  storeGrant(users, owner, source, grant);
}
export function storeGrant(users: Accounts, owner: Owner, source: string, grant: Partial<Tools>) {
  users.db
    .prepare('INSERT OR REPLACE INTO credentials VALUES(?,?,?)')
    .run(owner.id, source, seal(users, owner.id + '|' + source, JSON.stringify(grant)));
}
const contentPrefix = 'content:';
const contentSource = (platform: string, handle: string) => contentPrefix + platform + ':' + handle;
export function storeContentKey(
  users: Accounts,
  workspace: string,
  platform: string,
  handle: string,
  secret: string,
) {
  const source = contentSource(platform, handle);
  users.db
    .prepare('INSERT OR REPLACE INTO credentials VALUES(?,?,?)')
    .run(workspace, source, seal(users, workspace + '|' + source, secret));
}
export function contentKey(users: Accounts, workspace: string, platform: string, handle: string) {
  const source = contentSource(platform, handle);
  const row = users.db
    .prepare('SELECT data FROM credentials WHERE workspace=? AND source=?')
    .get(workspace, source);
  return row && unseal(users, workspace + '|' + source, String(row.data));
}
export function forgetContentKey(
  users: Accounts,
  workspace: string,
  platform: string,
  handle: string,
) {
  users.db
    .prepare('DELETE FROM credentials WHERE workspace=? AND source=?')
    .run(workspace, contentSource(platform, handle));
}
export function removeKey(users: Accounts, owner: Owner, source: string) {
  users.db.prepare('DELETE FROM credentials WHERE workspace=? AND source=?').run(owner.id, source);
  users.db
    .prepare('UPDATE jobs SET enabled=0 WHERE workspace=? AND source=?')
    .run(owner.id, source);
}
export function savedKeys(users: Accounts, id: string) {
  return users.db
    .prepare('SELECT source FROM credentials WHERE workspace=? ORDER BY source')
    .all(id)
    .map((row) => String(row.source))
    .filter((source) => !source.startsWith(contentPrefix));
}

/** Operator grants plus the owner's own keys. An owner's key wins for the same source. */
export function toolsFor(users: Accounts, owner: Owner): Tools {
  const tools: Tools = { ...users.invites.get(owner.email)?.tools };
  for (const row of users.db
    .prepare('SELECT source,data FROM credentials WHERE workspace=?')
    .all(owner.id)) {
    const source = String(row.source);
    if (source.startsWith(contentPrefix)) continue;
    if (needsSite(source) && !owner.host) continue;
    const plain = unseal(users, owner.id + '|' + source, String(row.data));
    if (!plain) continue;
    const saved = toolsSchema.safeParse(JSON.parse(plain));
    if (!saved.success) continue;
    const { analytics: own, ...rest } = saved.data;
    Object.assign(tools, rest);
    if (own)
      tools.analytics = [
        ...own,
        ...(tools.analytics ?? []).filter(
          (grant) => parseConfig(grant.config).resources[0]?.provider !== source,
        ),
      ];
  }
  return tools;
}
