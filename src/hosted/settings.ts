import * as z from 'zod/mini';
import { join } from 'node:path';
import { lstat } from 'node:fs/promises';
import { privateJson } from '../private-input.js';
import { checkPath } from '../installation.js';
import { invariant } from '../errors.js';

const key = z.string().check(z.minLength(1), z.maxLength(4096), z.regex(/^\S+$/));
const secret = z.string().check(z.minLength(32), z.maxLength(256), z.regex(/^\S+$/));
export const serviceOptions = z.strictObject({
  /** A free YouTube Data API key. Turns a channel @handle into its ID, once. */
  youtubeKey: z.optional(z.string().check(z.regex(/^[A-Za-z0-9_-]{30,60}$/))),
  /** Notes on which days an account opens its workspace, and tells the owner so. */
  pilot: z.optional(z.boolean()),
  signupLimit: z.optional(z.int().check(z.gte(1), z.lte(1000))),
  /** Encrypts keys that owners add themselves. Falls back to google.vaultKey. */
  vaultKey: z.optional(secret),
  google: z.optional(z.strictObject({ clientId: key, clientSecret: key, vaultKey: secret })),
  /** Authenticated submission over TLS, used instead of a local mail program. */
  mail: z.optional(
    z.strictObject({
      host: z.string().check(z.maxLength(253), z.regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/)),
      port: z.optional(z.int().check(z.gte(1), z.lte(65535))),
      username: key,
      password: key,
    }),
  ),
  billing: z.optional(
    z.strictObject({
      apiKey: key,
      webhookSecret: secret,
      price: z.string().check(z.regex(/^price_[a-zA-Z0-9]+$/)),
    }),
  ),
});
export type Services = z.infer<typeof serviceOptions>;
export async function readServices(root: string): Promise<Services> {
  const file = join(root, 'services.json');
  try {
    await lstat(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw e;
  }
  invariant(!((await checkPath(file)).mode & 0o077), 'Keep services private.');
  const result = serviceOptions.safeParse(await privateJson(file, 32768));
  invariant(result.success, 'Check services.json.');
  return result.data;
}

const slug = z.string().check(z.regex(/^[a-zA-Z0-9_.-]{1,80}$/));
/** Where the service keeps the account. */
const region = z.enum(['us', 'eu']);
/** The last part of a public page address. */
export const accountName = z.string().check(z.regex(/^[a-z0-9][a-z0-9_-]{0,79}$/));
const formId = z.string().check(z.regex(/^[A-Za-z0-9]{4,40}$/));
export const toolsSchema = z.strictObject({
  githubRoles: z.optional(
    z.array(z.enum(['OWNER', 'MEMBER', 'COLLABORATOR'])).check(z.minLength(1), z.maxLength(3)),
  ),
  ingestKey: z.optional(secret),
  calKey: z.optional(secret),
  sponsorKey: z.optional(secret),
  slack: z.optional(
    z
      .string()
      .check(
        z.regex(
          /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/,
        ),
      ),
  ),
  youtube: z.optional(
    z.strictObject({ key, term: z.string().check(z.minLength(3), z.maxLength(80)) }),
  ),
  linkedin: z.optional(
    z.union([
      z.strictObject({
        token: key,
        organization: z.string().check(z.regex(/^\d{1,20}$/)),
        version: z.string().check(z.regex(/^\d{6}$/)),
      }),
      z.strictObject({ organization: z.string().check(z.regex(/^\d{1,20}$/)), clientSecret: key }),
    ]),
  ),
  calcom: z.optional(key),
  calendly: z.optional(key),
  gumroad: z.optional(key),
  typeform: z.optional(z.strictObject({ key, form: formId })),
  tally: z.optional(z.strictObject({ key, form: formId })),
  jotform: z.optional(z.strictObject({ key, form: formId, region: z.optional(region) })),
  fillout: z.optional(z.strictObject({ key, form: formId, region: z.optional(region) })),
  acuity: z.optional(z.strictObject({ key, user: z.string().check(z.regex(/^\d{1,12}$/)) })),
  hubspot: z.optional(key),
  eventbrite: z.optional(key),
  polar: z.optional(key),
  savvycal: z.optional(key),
  tidycal: z.optional(key),
  luma: z.optional(key),
  teachable: z.optional(key),
  opencollective: z.optional(accountName),
  stripelinks: z.optional(key),
  paddle: z.optional(key),
  kofi: z.optional(key),
  buymeacoffee: z.optional(key),
  payhip: z.optional(z.string().check(z.regex(/^[a-f0-9]{64}$/))),
  stripe: z.optional(key),
  mailchimp: z.optional(
    z.strictObject({ key, region: z.string().check(z.regex(/^us[1-9]\d?$/)), campaign: slug }),
  ),
  ga4: z.optional(
    z.strictObject({
      property: z.string().check(z.regex(/^\d{1,20}$/)),
      clientId: key,
      clientSecret: key,
      refreshToken: key,
    }),
  ),
  analytics: z.optional(
    z
      .array(
        z.strictObject({
          config: z.unknown(),
          token: key,
          goal: z.optional(z.string().check(z.minLength(1), z.maxLength(80))),
        }),
      )
      .check(z.maxLength(4)),
  ),
});
export type Tools = z.infer<typeof toolsSchema>;
