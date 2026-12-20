import * as z from 'zod/mini';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { parseConfig, type Config } from '../config.js';
import { prepareInstallation } from '../installation.js';
import { invariant } from '../errors.js';
import { toolsSchema } from './settings.js';
import {
  type Grant,
  type Owner,
  type Accounts,
  type Invitations,
  mailbox,
  idleDue,
} from './accounts.js';

const domain = z
  .string()
  .check(z.maxLength(253), z.regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/));
const identifier = z.string().check(z.regex(/^[a-f0-9]{32}$/i));
const credential = z.string().check(z.minLength(1), z.maxLength(4096), z.regex(/^\S+$/));
const access = {
  host: domain,
  clientId: credential,
  clientSecret: credential,
  refreshToken: credential,
};
const invitations = z
  .array(
    z.strictObject({
      email: z.string().check(z.refine(mailbox)),
      tools: z.optional(toolsSchema),
      search: z.optional(z.strictObject(access)),
      cloudflare: z.optional(
        z.strictObject({
          host: domain,
          accountId: identifier,
          siteTag: identifier,
          token: z.string().check(z.minLength(1), z.maxLength(2048), z.regex(/^\S+$/)),
        }),
      ),
    }),
  )
  .check(z.maxLength(1000));
export function readInvitations(input: unknown): Invitations {
  const rows = invitations.safeParse(input);
  invariant(rows.success, 'Check the private invitation list.');
  const invites: Invitations = new Map();
  for (const row of rows.data) {
    invariant(!invites.has(row.email), 'Duplicate invitation.');
    const { email, ...grants } = row;
    invariant(
      !grants.search || !grants.cloudflare || grants.search.host === grants.cloudflare.host,
      'Use one website per invitation.',
    );
    invites.set(email, grants);
  }
  return invites;
}
export function websiteConfig(grant: Grant) {
  return parseConfig({
    version: 1,
    connections: [{ id: 'analytics', provider: 'cloudflare', tokenEnv: 'SITE_TOKEN' }],
    resources: [
      {
        id: 'site',
        provider: 'cloudflare',
        connection: 'analytics',
        accountId: grant.accountId,
        siteTag: grant.siteTag,
        hostname: grant.host,
        groups: ['totals', 'pages', 'referrers'],
      },
    ],
    projects: [
      {
        id: 'website',
        label: grant.host,
        resources: [{ resource: 'site' }],
        websites: [{ id: 'site', hostname: grant.host, sources: ['site'] }],
      },
    ],
    settings: { lookbackDays: 21, requestTimeoutMs: 10000 },
  });
}
const setup = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('website'),
    host: domain,
    goal: z.enum(['bookings', 'enquiries', 'calls', 'orders', 'signups']),
    automatic: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('project'),
    name: z.string().check(z.minLength(1), z.maxLength(80), z.regex(/^[^\x00-\x1f\x7f<>]+$/)),
    github: z.string(),
    npm: z.string(),
    pypi: z.string(),
  }),
]);
export function plan(input: unknown, grant?: Grant) {
  const result = setup.safeParse(input);
  invariant(result.success, 'Check the website address or project details.');
  const s = result.data;
  if (s.kind === 'website') {
    invariant(
      !s.automatic || grant?.host === s.host,
      'Use the exact website listed in the invitation.',
    );
    return {
      kind: s.kind,
      host: s.host,
      goal: s.goal,
      source: s.automatic ? 'cloudflare' : 'manual',
      config: s.automatic ? websiteConfig(grant!) : undefined,
    };
  }
  const resources = [];
  if (s.github) {
    invariant(
      /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$/.test(s.github),
      'Use owner/repository.',
    );
    resources.push({
      id: 'repository',
      provider: 'github',
      repository: s.github,
      groups: ['repository', 'releases'],
    });
  }
  if (s.npm) {
    invariant(
      /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(s.npm),
      'Use a lowercase package name.',
    );
    resources.push({ id: 'package', provider: 'npm', package: s.npm });
  }
  if (s.pypi) resources.push({ id: 'python', provider: 'pypi', package: s.pypi });
  invariant(s.name.trim() && resources.length, 'Add a name and at least one public source.');
  const config = parseConfig({
    version: 1,
    resources,
    projects: [
      { id: 'project', label: s.name, resources: resources.map(({ id }) => ({ resource: id })) },
    ],
    settings: { lookbackDays: 30, requestTimeoutMs: 10000 },
  });
  return { kind: s.kind, host: null, goal: null, source: 'public', config };
}
export function checkGrant(config: Config, owner: Owner, grant?: Grant) {
  if (owner.source === 'cloudflare')
    invariant(
      grant &&
        owner.host === grant.host &&
        JSON.stringify(config) === JSON.stringify(websiteConfig(grant)),
      'Website authorization changed.',
    );
  else
    invariant(
      owner.source === 'public' &&
        !config.connections.length &&
        config.resources.every((r) => ['github', 'npm', 'pypi'].includes(r.provider)),
      'Unexpected installation.',
    );
}
export async function provision(root: string, users: Accounts, owner: Owner, input: unknown) {
  invariant(!owner.kind, 'This account already has a workspace.');
  const p = plan(input, users.invites.get(owner.email)?.cloudflare);
  // The exclusive directory also guards simultaneous first-use requests. Never adopt a leftover directory.
  if (p.config) await prepareInstallation(root, owner.id, p.config, true);
  else await mkdir(join(root, owner.id), { mode: 0o700 });
  const result = users.db
    .prepare(
      'UPDATE owners SET kind=?,host=?,goal=?,source=?,state=?,due=? WHERE id=? AND kind IS NULL',
    )
    .run(
      p.kind,
      p.host,
      p.goal,
      p.source,
      p.source === 'manual' ? 'manual' : 'queued',
      p.source === 'manual' ? idleDue : 0,
      owner.id,
    );
  invariant(result.changes, 'Workspace already exists.');
}
