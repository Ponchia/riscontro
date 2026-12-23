import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import * as z from 'zod/mini';
import { mailbox, type Accounts, type Owner } from './accounts.js';
import { plan, provision } from './setup.js';
import { invariant } from '../errors.js';
import { summary } from './week.js';
import { history, lastWeek } from './history.js';
import { openInstallation } from '../installation.js';
import { projectInfo } from './sources.js';
import { snapshot, prefs, signals, readSnapshot } from './signals.js';
import { exportContent } from '../content/library.js';
import { savedPage } from './page.js';

export function spaces(users: Accounts, owner: Owner) {
  const root = users.primary(owner.id);
  const rows = users.db
    .prepare(
      'SELECT o.id,o.kind,o.host,m.label FROM owners o LEFT JOIN members m ON m.child=o.id WHERE (o.id=? OR m.parent=?) AND o.kind IS NOT NULL ORDER BY m.parent,m.label',
    )
    .all(root, root);
  return rows.map((r) => ({
    id: String(r.id),
    kind: r.kind,
    label: String(
      r.host ??
        r.label ??
        projectInfo(users, { ...owner, id: String(r.id) })?.name ??
        'Main project',
    ),
  }));
}
export function selectSpace(users: Accounts, owner: Owner, id: string) {
  invariant(
    spaces(users, owner).some((s) => s.id === id),
    'Choose your workspace.',
  );
  const root = users.primary(owner.id);
  if (id === root) users.db.prepare('DELETE FROM selected WHERE parent=?').run(root);
  else users.db.prepare('INSERT OR REPLACE INTO selected VALUES(?,?)').run(root, id);
}
export function limit(users: Accounts, owner: Owner) {
  return users.paid(owner.id) ? 10 : users.services.billing ? 2 : 3;
}
export async function createSpace(
  root: string,
  users: Accounts,
  owner: Owner,
  input: unknown,
  now = new Date(),
) {
  const db = users.db,
    parent = users.primary(owner.id),
    setup = plan(input);
  invariant(
    owner.kind &&
      setup.source !== 'cloudflare' &&
      Number(db.prepare('SELECT count(*) n FROM members WHERE parent=?').get(parent)?.n) <
        limit(users, owner) - 1,
    'Workspace limit.',
  );
  const id = randomUUID(),
    email = '!' + id;
  const label = setup.host ?? setup.name ?? setup.config!.projects[0]!.label;
  db.prepare('INSERT INTO owners(email,id,paused) VALUES(?,?,1)').run(email, id);
  db.prepare('INSERT INTO members VALUES(?,?,?)').run(id, parent, label);
  try {
    const child = db.prepare('SELECT * FROM owners WHERE id=?').get(id) as unknown as Owner;
    await provision(root, users, child, input, now);
    invariant(users.active(parent), 'Inactive account.');
    db.prepare('UPDATE owners SET paused=0 WHERE id=?').run(id);
    selectSpace(users, owner, id);
  } catch (e) {
    db.prepare('DELETE FROM members WHERE child=?').run(id);
    db.prepare('DELETE FROM owners WHERE id=? AND kind IS NULL').run(id);
    throw e;
  }
}
export function share(users: Accounts, owner: Owner, email: string, remove: boolean) {
  const db = users.db;
  invariant(mailbox(email) && email !== users.address(owner.id), 'Check viewer address.');
  const viewer = db
    .prepare(
      'SELECT o.id FROM owners o LEFT JOIN addresses a ON a.original=o.email WHERE COALESCE(a.address,o.email)=?',
    )
    .get(email);
  if (!viewer || !users.active(String(viewer.id))) return;
  if (remove)
    db.prepare('DELETE FROM shares WHERE workspace=? AND viewer=?').run(owner.id, viewer.id!);
  else if (
    Number(db.prepare('SELECT count(*) n FROM shares WHERE workspace=?').get(owner.id)?.n) < 5
  )
    db.prepare('INSERT OR IGNORE INTO shares VALUES(?,?)').run(owner.id, viewer.id!);
}
export async function sharedReports(root: string, users: Accounts, owner: Owner, now: Date) {
  const viewer = users.primary(owner.id);
  const grants = users.db
    .prepare(
      'SELECT o.* FROM owners o JOIN shares s ON s.workspace=o.id WHERE s.viewer=? AND o.kind IS NOT NULL LIMIT 8',
    )
    .all(viewer) as unknown as Owner[];
  const reports = [];
  for (const o of grants) {
    if (!users.active(o.id)) continue;
    const report = await summary(
      join(root, o.id),
      o,
      users.invites.get(o.email)?.cloudflare,
      now,
      users,
    ).catch(() => null);
    if (
      !report ||
      !users.db.prepare('SELECT 1 FROM shares WHERE workspace=? AND viewer=?').get(o.id, viewer)
    )
      continue;
    reports.push({
      name: o.host ?? projectInfo(users, o)?.name ?? 'Shared project',
      week: report.window.from,
      lines: report.lines.filter(Boolean).slice(0, 3),
    });
  }
  return reports;
}
export function pair(users: Accounts, owner: Owner, id: string) {
  invariant(
    !id || spaces(users, owner).some((s) => s.id === id && s.kind !== owner.kind),
    'Choose your own complementary workspace.',
  );
  snapshot(users, owner.id, 'pair', id);
}
export async function paired(root: string, users: Accounts, owner: Owner, id: string, now: Date) {
  if (!id || !spaces(users, owner).some((s) => s.id === id && s.kind !== owner.kind)) return;
  const target = users.db.prepare('SELECT * FROM owners WHERE id=?').get(id) as unknown as Owner;
  const report = await summary(
    join(root, id),
    target,
    users.invites.get(target.email)?.cloudflare,
    now,
    users,
  ).catch(() => null);
  const lines = report?.lines.filter(Boolean).slice(0, 3) ?? ['No report available for this week.'];
  const discovery = report?.weeks[0]?.discovery;
  if (discovery)
    lines.push(
      'Search · ' + (discovery[1] ?? '—') + ' clicks · ' + (discovery[0] ?? '—') + ' impressions',
    );
  return {
    label: target.host ?? projectInfo(users, target)?.name ?? 'Project',
    lines,
    releases: report?.releases ?? [],
    signals: signals(users, target, now),
  };
}

export async function archive(root: string, users: Accounts, owner: Owner, now: Date) {
  const id = owner.id;
  invariant(users.spend(id, 'export', +now, 8), 'Export limit.');
  let project;
  if (owner.source !== 'manual') {
    const { store } = await openInstallation(join(root, id));
    try {
      project = await store.export(20000);
    } finally {
      store.driver.close?.();
    }
  }
  // 64 ordinary series, eight event series and future appointment
  // dates can exceed 25,000 readings. Never return a partial archive.
  const entries = users.db
    .prepare(
      'SELECT source,metric,tag,day,count,revision FROM daily WHERE workspace=? ORDER BY day,source,metric,tag LIMIT 30001',
    )
    .all(id);
  invariant(entries.length <= 30000, 'Too many daily readings to export.');
  return {
    version: 1,
    site: owner.host,
    goal: owner.goal,
    created: now.toISOString(),
    settings: prefs(users, id),
    focus: readSnapshot<string>(users, id, 'focus'),
    milestones: readSnapshot(users, id, 'milestones') ?? [],
    weekly: await history(join(root, id), lastWeek(now).from),
    entries,
    content: exportContent(users.db, id),
    page: savedPage(users, id),
    project,
    reviewedLinks: users.db
      .prepare('SELECT source,url,until FROM favorites WHERE workspace=? AND until>?')
      .all(id, +now),
    campaigns: users.db
      .prepare('SELECT tag,path,source,medium FROM campaigns WHERE workspace=?')
      .all(id),
    connections: users.db
      .prepare('SELECT source,enabled,last,issue FROM jobs WHERE workspace=?')
      .all(id),
  };
}
export function stopAll(users: Accounts, id: string) {
  const db = users.db;
  db.prepare('UPDATE owners SET paused=1,weekly=0,alerts=0 WHERE id=?').run(id);
  db.prepare('UPDATE search_sync SET enabled=0 WHERE owner=?').run(id);
  db.prepare(
    "DELETE FROM snapshots WHERE workspace=? AND source IN ('report:youtube','report:linkedin','ga4-consent')",
  ).run(id);
  db.prepare('UPDATE jobs SET enabled=0 WHERE workspace=?').run(id);
  db.prepare('DELETE FROM mappings WHERE workspace=?').run(id);
  db.prepare(
    'INSERT INTO links(workspace,stop) VALUES(?,1) ON CONFLICT(workspace) DO UPDATE SET stop=1,notify=0',
  ).run(id);
  // Followed accounts, personal keys the public page and the email link go. Saved posts and their counts stay.
  for (const table of [
    'authorizations',
    'credentials',
    'content_accounts',
    'pages',
    'week_links',
    'consent',
    'shares',
    'favorites',
    'dismissed',
  ])
    db.prepare('DELETE FROM ' + table + ' WHERE workspace=?').run(id);
}
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
export async function identity(users: Accounts, owner: Owner, data: unknown, now: Date) {
  const parsed = z
    .strictObject({
      action: z.enum(['address', 'delete']),
      email: z.optional(z.string()),
      code: z.optional(z.string()),
      proof: z.optional(z.string()),
    })
    .safeParse(data);
  invariant(parsed.success, 'Choose an account action.');
  const { action, email, code, proof } = parsed.data;
  const db = users.db,
    id = users.primary(owner.id),
    current = users.address(id);
  if (action === 'address')
    invariant(
      email &&
        mailbox(email) &&
        !users.invites.has(email) &&
        !db.prepare('SELECT 1 FROM owners WHERE email=?').get(email) &&
        !db.prepare('SELECT 1 FROM addresses WHERE address=?').get(email),
      'Address unavailable.',
    );
  if (action === 'delete') invariant(!users.paid(id), 'Cancel the active subscription first.');
  const intent = action + '|' + (email ?? '');
  if (!code) {
    invariant(users.spend(id, 'identity', +now, 4), 'Confirmation limit.');
    const previous = randomBytes(18).toString('base64url'),
      next = action === 'address' ? randomBytes(18).toString('base64url') : '';
    db.prepare('INSERT OR REPLACE INTO confirmations VALUES(?,?,?,?,0)').run(
      id,
      hash(previous + '|' + next),
      intent,
      +now,
    );
    await users.send(
      current,
      'Confirm Riscontro account change',
      (action === 'delete'
        ? 'Request deletion of all your workspaces'
        : 'Change sign-in address to ' + email) +
        '\n\n' +
        previous,
    );
    if (next)
      await users.send(
        email!,
        'Verify your new Riscontro address',
        'Confirm your new email\n\n' + next,
      );
    return { pending: true };
  }
  const row = db
    .prepare(
      'UPDATE confirmations SET attempts=attempts+1 WHERE owner=? AND attempts<5 AND issued>? RETURNING digest,action',
    )
    .get(id, +now - 600000);
  invariant(
    row && row.action === intent && row.digest === hash(code + '|' + (proof ?? '')),
    'Invalid confirmation.',
  );
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM confirmations WHERE owner=?').run(id);
    db.prepare('DELETE FROM codes WHERE email IN (?,?,?)').run(
      current,
      email ?? '',
      users.rootEmail(id),
    );
    db.prepare('UPDATE owners SET session=NULL,expires=NULL WHERE id=?').run(id);
    db.prepare('DELETE FROM shares WHERE viewer=?').run(id);
    if (action === 'address') {
      db.prepare(
        'INSERT INTO addresses VALUES(?,?) ON CONFLICT(original) DO UPDATE SET address=excluded.address',
      ).run(users.rootEmail(id), email!);
    } else {
      db.prepare('INSERT INTO removal VALUES(?,?)').run(id, +now);
      for (const s of [...spaces(users, owner), { id }]) stopAll(users, s.id);
    }
    db.exec('COMMIT');
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
  return { pending: false };
}
