import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Accounts, Owner } from './accounts.js';
import { invariant } from '../errors.js';
import { text, object, array } from '../validation.js';
import { dateInZone } from '../time.js';
import { linkedinItem, type Snapshot } from './providers.js';
import { signed, prefs, snapshot, readSnapshot } from './signals.js';
import { remote, form } from './remote.js';
import { payment, type PaymentSource } from './payments.js';
import { toolsFor } from './vault.js';
import type { Fetcher } from '../http.js';

export async function linkedinHook(req: Request, users: Accounts, id: string, now: Date) {
  const db = users.db;
  const owner = db
    .prepare(
      "SELECT o.email FROM owners o JOIN jobs j ON o.id=j.workspace WHERE o.id=? AND o.paused=0 AND j.source='linkedin' AND j.enabled=1",
    )
    .get(id);
  const grant = owner && users.invites.get(String(owner.email))?.tools?.linkedin;
  if (!grant || !('clientSecret' in grant) || !users.active(id) || prefs(users, id).stop)
    return new Response(null, { status: 404 });
  const url = new URL(req.url);
  const mac = () => createHmac('sha256', grant.clientSecret);
  if (req.method === 'GET') {
    const challengeCode = url.searchParams.get('challengeCode');
    if (
      url.searchParams.size !== 1 ||
      !challengeCode ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(challengeCode)
    )
      return new Response(null, { status: 400 });
    return Response.json({
      challengeCode,
      challengeResponse: mac().update(challengeCode).digest('hex'),
    });
  }
  if (req.method !== 'POST' || url.search) return new Response(null, { status: 400 });
  const raw = Buffer.from(await req.arrayBuffer());
  const signature = req.headers.get('x-li-signature') ?? '';
  if (
    !/^[a-f0-9]{64}$/.test(signature) ||
    !timingSafeEqual(
      mac().update('hmacsha256=').update(raw).digest(),
      Buffer.from(signature, 'hex'),
    )
  )
    return new Response(null, { status: 403 });
  const data = object(JSON.parse(raw.toString('utf8')));
  if (data.type !== 'ORGANIZATION_SOCIAL_ACTION_NOTIFICATIONS')
    return new Response(null, { status: 204 });
  const batch = array(data.notifications);
  invariant(batch.length <= 10, 'Notification limit.');
  if (
    !users.active(id) ||
    !db
      .prepare(
        "SELECT 1 FROM jobs j JOIN owners o ON o.id=j.workspace WHERE o.id=? AND o.paused=0 AND j.source='linkedin' AND j.enabled=1",
      )
      .get(id)
  )
    return new Response(null, { status: 403 });
  const previous = readSnapshot<Snapshot>(users, id, 'report:linkedin');
  let items = previous?.items.filter((i) => i.expires && i.expires > +now) ?? [];
  db.exec('BEGIN IMMEDIATE');
  try {
    let changed = false;
    for (const entry of batch) {
      const row = object(entry);
      const item = linkedinItem(row, grant.organization);
      if (!item) continue;
      const stamp = Number(row.lastModifiedAt);
      if (
        !Number.isSafeInteger(stamp) ||
        stamp > +now + 300000 ||
        stamp <= +now - 604800000 ||
        !/^\d{1,24}$/.test(String(row.notificationId))
      )
        continue;
      const key = mac()
        .update('notification:' + grant.organization + ':' + String(row.notificationId))
        .digest('hex');
      if (!db.prepare('INSERT OR IGNORE INTO deliveries VALUES(?,?,?)').run(id, key, +now).changes)
        continue;
      if (!users.spend(id, 'linkedin', +now, 250)) return new Response(null, { status: 429 });
      items = [
        { ...item, expires: Math.min(stamp, +now) + 604800000 },
        ...items.filter((i) => i.url !== item.url),
      ].slice(0, 20);
      changed = true;
    }
    if (changed) {
      snapshot(users, id, 'report:linkedin', {
        date: dateInZone(now),
        note: 'Recent Page mentions received by webhook.',
        items,
      });
      db.prepare("UPDATE jobs SET last=?,issue=NULL WHERE workspace=? AND source='linkedin'").run(
        +now,
        id,
      );
    }
    db.exec('COMMIT');
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
  return new Response(null, { status: 204 });
}

export async function eventHook(
  req: Request,
  users: Accounts,
  source: 'cal' | 'sponsors',
  id: string,
  now: Date,
) {
  const db = users.db;
  const o = db
    .prepare('SELECT * FROM owners WHERE id=? AND paused=0 AND kind IS NOT NULL')
    .get(id) as unknown as Owner | undefined;
  const tools = o && users.invites.get(o.email)?.tools;
  const key = source === 'cal' ? tools?.calKey : tools?.sponsorKey;
  if (!key || !users.active(id) || prefs(users, id).stop)
    return new Response(null, { status: 403 });
  const raw = Buffer.from(await req.arrayBuffer());
  const mac = (
    req.headers.get(source === 'cal' ? 'x-cal-signature-256' : 'x-hub-signature-256') ?? ''
  ).replace(/^sha256=/, '');
  if (
    !/^[a-f0-9]{64}$/.test(mac) ||
    !timingSafeEqual(createHmac('sha256', key).update(raw).digest(), Buffer.from(mac, 'hex'))
  )
    return new Response(null, { status: 403 });
  const data = object(JSON.parse(raw.toString('utf8')));
  let metric: string, identity: string, at: number, scheduled: string | undefined;
  if (source === 'cal') {
    const payload = object(data.payload);
    const type = data.triggerEvent;
    if (!['BOOKING_CREATED', 'BOOKING_CANCELLED', 'BOOKING_RESCHEDULED'].includes(String(type)))
      return new Response(null, { status: 204 });
    metric =
      type === 'BOOKING_CREATED'
        ? 'bookings'
        : type === 'BOOKING_CANCELLED'
          ? 'cancelled'
          : 'rescheduled';
    identity = String(payload.uid ?? payload.bookingId ?? '');
    at = Date.parse(text(data.createdAt));
    if (payload.startTime && identity) {
      const start = Date.parse(text(payload.startTime));
      invariant(
        Number.isFinite(start) && Math.abs(start - +now) <= 365 * 86400000,
        'Invalid appointment date.',
      );
      scheduled = dateInZone(new Date(start));
      if (metric === 'rescheduled') identity += '|' + start + '|' + at;
    }
  } else {
    if (
      req.headers.get('x-github-event') !== 'sponsorship' ||
      !['created', 'cancelled'].includes(String(data.action))
    )
      return new Response(null, { status: 204 });
    const entry = object(data.sponsorship);
    metric = data.action === 'created' ? 'started' : 'cancelled';
    identity = text(entry.node_id);
    // GitHub cancellations have no reliable business date. Keep the delivery day.
    at = +now;
  }
  const saved = count(users, id, source, key, { metric, identity, at, scheduled }, now);
  return new Response(null, { status: saved });
}
/** Ko-fi, Buy Me a Coffee and Payhip accept only 200 as an answer and retry anything else. */
export async function paymentHook(
  req: Request,
  users: Accounts,
  source: PaymentSource,
  id: string,
  now: Date,
) {
  const owner = users.db
    .prepare('SELECT * FROM owners WHERE id=? AND paused=0 AND kind IS NOT NULL')
    .get(id) as unknown as Owner | undefined;
  if (!owner || !users.active(id) || prefs(users, id).stop)
    return new Response(null, { status: 403 });
  const secret = toolsFor(users, owner)[source];
  if (!secret) return new Response(null, { status: 403 });
  let found;
  try {
    found = payment(source, secret, Buffer.from(await req.arrayBuffer()), req.headers);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (found === undefined) return new Response(null, { status: 403 });
  const saved = found ? count(users, id, source, secret, found, now) : 204;
  return new Response(null, { status: saved === 204 ? 200 : saved });
}
/** Adds one event to its day. A repeated delivery changes nothing. */
function count(
  users: Accounts,
  id: string,
  source: string,
  key: string,
  {
    metric,
    identity,
    at,
    scheduled,
  }: { metric: string; identity: string; at: number; scheduled?: string | undefined },
  now: Date,
) {
  const db = users.db;
  invariant(
    identity && Number.isFinite(at) && at <= +now + 300000 && at >= +now - 30 * 86400000,
    'Invalid event.',
  );
  const ref = createHmac('sha256', key)
    .update(JSON.stringify([source, metric, identity]))
    .digest('hex');
  if (
    !users.active(id) ||
    prefs(users, id).stop ||
    !db.prepare('SELECT 1 FROM owners WHERE id=? AND paused=0').get(id)
  )
    return 403;
  if (db.prepare('SELECT 1 FROM deliveries WHERE workspace=? AND key=?').get(id, ref)) return 204;
  if (!users.spend(id, 'event', +now, users.paid(id) ? 2000 : 250)) return 429;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('INSERT INTO deliveries VALUES(?,?,?)').run(id, ref, +now);
    const add = db.prepare(
      "INSERT INTO daily VALUES(?,?,?,'events',?,1,?) ON CONFLICT(workspace,source,metric,tag,day) DO UPDATE SET count=count+1,revision=excluded.revision",
    );
    add.run(id, source, metric, dateInZone(new Date(at)), +now);
    if (scheduled) add.run(id, source, 'appointment_day_' + metric, scheduled, +now);
    db.prepare('DELETE FROM deliveries WHERE workspace=? AND received<?').run(
      id,
      +now - 366 * 86400000,
    );
    db.exec('COMMIT');
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
  return 204;
}

export async function paymentLink(
  users: Accounts,
  owner: Owner,
  origin: string,
  now: Date,
  fetcher?: Fetcher,
) {
  const billing = users.services.billing;
  const id = users.primary(owner.id);
  invariant(billing && users.spend(id, 'billing', +now, 10), 'Billing unavailable.');
  const plan = users.db
    .prepare('SELECT customer,active,subscription FROM plans WHERE owner=?')
    .get(id);
  let portal = !!plan?.customer;
  if (plan?.customer && !plan.active) {
    const subscription = object(
      await remote(fetcher, 'https://api.stripe.com/v1/subscriptions/' + text(plan.subscription), {
        headers: { Authorization: 'Bearer ' + billing.apiKey },
      }),
    );
    invariant(
      subscription.customer === plan.customer &&
        subscription.id === plan.subscription &&
        object(subscription.metadata).workspace === id,
      'Check plan.',
    );
    portal = !['canceled', 'incomplete_expired'].includes(String(subscription.status));
  }
  const fields: Record<string, string> =
    portal && plan?.customer
      ? { customer: String(plan.customer), return_url: origin + '/account' }
      : {
          ...(plan?.customer ? { customer: String(plan.customer) } : {}),
          mode: 'subscription',
          success_url: origin + '/account',
          cancel_url: origin + '/account',
          'line_items[0][price]': billing.price,
          'line_items[0][quantity]': '1',
          'subscription_data[metadata][workspace]': id,
        };
  const session = object(
    await remote(
      fetcher,
      'https://api.stripe.com/v1/' + (portal ? 'billing_portal' : 'checkout') + '/sessions',
      form(fields, {
        Authorization: 'Bearer ' + billing.apiKey,
        'Idempotency-Key':
          id +
          '-' +
          (portal ? 'manage' : 'new-' + String(plan?.subscription ?? 'initial')) +
          '-' +
          Math.floor(+now / 900000),
      }),
    ),
  );
  const url = new URL(text(session.url));
  invariant(
    url.origin === (portal ? 'https://billing.stripe.com' : 'https://checkout.stripe.com') &&
      !url.username &&
      !url.password,
    'Invalid billing destination.',
  );
  return url.href;
}
export async function billingHook(req: Request, users: Accounts, now: Date, fetcher?: Fetcher) {
  const billing = users.services.billing;
  if (!billing) return new Response(null, { status: 404 });
  const parts = (req.headers.get('stripe-signature') ?? '').split(',');
  const stamp = parts.find((p) => p.startsWith('t='))?.slice(2) ?? '';
  const raw = await req.text();
  if (
    !parts.some(
      (p) => p.startsWith('v1=') && signed(billing.webhookSecret, stamp, raw, p.slice(3), now),
    )
  )
    return new Response(null, { status: 403 });
  const event = object(JSON.parse(raw));
  if (
    ![
      'customer.subscription.created',
      'customer.subscription.updated',
      'customer.subscription.deleted',
    ].includes(String(event.type))
  )
    return new Response(null, { status: 204 });
  const sub = object(object(event.data).object),
    workspace = object(sub.metadata).workspace;
  if (
    typeof workspace !== 'string' ||
    !users.active(workspace) ||
    users.primary(workspace) !== workspace
  )
    return new Response(null, { status: 204 });
  const id = text(sub.id);
  invariant(/^sub_[A-Za-z0-9]+$/.test(id), 'Invalid subscription.');
  // Retrieve the current subscription so a delayed notification cannot re-enable a cancellation.
  const current = object(
    await remote(fetcher, 'https://api.stripe.com/v1/subscriptions/' + id, {
      headers: { Authorization: 'Bearer ' + billing.apiKey },
    }),
  );
  invariant(
    current.id === id &&
      object(current.metadata).workspace === workspace &&
      current.customer === sub.customer,
    'Invalid subscription scope.',
  );
  if (!users.active(workspace)) return new Response(null, { status: 204 });
  const customer = text(current.customer);
  const eligible = array(object(current.items).data).some(
    (i) => object(object(i).price).id === billing.price,
  );
  const active = eligible && ['active', 'trialing'].includes(String(current.status));
  users.db
    .prepare(
      'INSERT INTO plans VALUES(?,?,?,?,?) ON CONFLICT(owner) DO UPDATE SET active=excluded.active,subscription=excluded.subscription,updated=excluded.updated WHERE customer=excluded.customer AND (subscription=excluded.subscription OR (active=0 AND excluded.active=1)) AND updated<=excluded.updated',
    )
    .run(workspace, customer, id, +active, +now);
  return new Response(null, { status: 204 });
}
