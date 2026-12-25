import { createHash } from 'node:crypto';
import { join } from 'node:path';
import * as z from 'zod/mini';
import { asset, isHostedAsset, packedAsset } from '../server.js';
import { handle, secure } from '../api/handler.js';
import { openInstallation } from '../installation.js';
import { RiscontroError } from '../errors.js';
import { type Accounts, type Owner } from './accounts.js';
import { checkGrant, provision } from './setup.js';
import { summary } from './week.js';
import { saveCheckin, importWeeks, saveTarget, transaction, saveLanding } from './history.js';
import { changeChoice, finishReview } from './actions.js';
import { discoveryStatus, setDiscovery } from './discovery.js';
import { command, portal } from './portal.js';
import { contentAction, platformChoices, withChannels } from './content.js';
import { pagePreview, publicPage } from './page.js';
import { weekAnswer, weekPage } from './note.js';
import { recordVisit } from './pilot.js';
import { receive, snapshot, prefs as reportingPrefs } from './signals.js';
import { eventHook, billingHook, linkedinHook, paymentHook } from './hooks.js';
import type { PaymentSource } from './payments.js';
import type { Fetcher } from '../http.js';

const prefs = z.strictObject({ weekly: z.boolean(), alerts: z.boolean(), paused: z.boolean() });
const csrf = (session: string) =>
  createHash('sha256')
    .update('hosted-write:' + session)
    .digest('hex');
const cookie = '__Host-riscontro=';
const header = (session: string) =>
  cookie +
  session +
  '; Path=/; Max-Age=' +
  (session ? '86400' : '0') +
  '; HttpOnly; Secure; SameSite=Strict';
const error = (status: number, message: string) => Response.json({ error: message }, { status });
const redirect = (where: string, session?: string) =>
  new Response(null, {
    status: 303,
    headers: {
      Location: where,
      ...(session === undefined ? {} : { 'Set-Cookie': header(session) }),
    },
  });
const webPage = (html: string | undefined) =>
  new Response(html ?? 'This page is not available.', {
    status: html ? 200 : 404,
    headers: { 'Content-Type': (html ? 'text/html' : 'text/plain') + '; charset=utf-8' },
  });
async function dashboardAsset(path: string) {
  const response = await asset(path);
  if (path !== '/index.html') return response;
  const html = (await response.text()).replace(
    '<span id="freshness"',
    '<a data-hosted href="/account">My workspace</a><span id="freshness"',
  );
  return new Response(html, { headers: response.headers });
}
export class HostedService {
  constructor(
    readonly root: string,
    readonly users: Accounts,
    readonly origin: string,
    readonly fetcher?: Fetcher,
  ) {}
  async respond(request: Request, now = new Date()): Promise<Response> {
    try {
      const response = secure(await this.route(request, now));
      // Scripts and styles are public and the same for everyone. Browsers may
      // keep them, but must ask whether they changed. Everything else is private.
      if (response.headers.has('ETag') && isHostedAsset(new URL(request.url).pathname))
        response.headers.set('Cache-Control', 'no-cache');
      return response;
    } catch (e) {
      if (
        e instanceof RiscontroError &&
        e.code === 'CONFLICT' &&
        new URL(request.url).pathname === '/account/checkin'
      )
        return secure(
          error(409, 'This week has changed. Reload the page before editing it again.'),
        );
      if (
        e instanceof RiscontroError &&
        e.code === 'CONFIG' &&
        new URL(request.url).pathname === '/account/setup'
      )
        return secure(error(400, e.message));
      if (e instanceof RiscontroError && ['CONFIG', 'SCHEMA'].includes(e.code))
        return secure(
          error(400, 'Check the source, address and weekly totals. No changes were accepted.'),
        );
      return secure(error(503, 'Workspace temporarily unavailable. Please try again later.'));
    }
  }
  private async route(req: Request, now: Date) {
    const url = new URL(req.url),
      path = url.pathname,
      at = now.getTime();
    if (url.origin !== this.origin) return error(403, 'Unknown origin.');
    const linkedin = path.match(/^\/hooks\/linkedin\/([a-f0-9-]{36})$/);
    if (linkedin && !req.headers.has('cookie'))
      return linkedinHook(req, this.users, linkedin[1]!, now);
    if (
      req.method === 'POST' &&
      path.startsWith('/hooks/') &&
      !url.search &&
      !req.headers.has('cookie')
    ) {
      if (path === '/hooks/totals') return receive(this.users, req, now);
      if (path === '/hooks/billing') return billingHook(req, this.users, now, this.fetcher);
      const hook = path.match(/^\/hooks\/(cal|sponsors)\/([a-f0-9-]{36})$/);
      if (hook) return eventHook(req, this.users, hook[1] as 'cal' | 'sponsors', hook[2]!, now);
      const paid = path.match(/^\/hooks\/(kofi|buymeacoffee|payhip)\/([a-f0-9-]{36})$/);
      if (paid) return paymentHook(req, this.users, paid[1] as PaymentSource, paid[2]!, now);
      return error(404, 'Unknown hook.');
    }
    const week = path.match(/^\/w\/([A-Za-z0-9_-]{22})$/)?.[1];
    if (week) return this.week(req, url, week, now);
    const raw = (req.headers.get('cookie') ?? '')
      .split(';')
      .map((c) => c.trim())
      .filter((c) => c.startsWith(cookie));
    const session = raw.length === 1 ? raw[0]!.slice(cookie.length) : '';
    const owner = this.users.owner(session, at);
    if (req.method === 'POST') {
      const site = req.headers.get('sec-fetch-site'),
        origin = req.headers.get('origin');
      const logout = path === '/logout';
      if (
        (site && site !== 'same-origin') ||
        (origin !== this.origin && !(logout && origin === 'null' && site === 'same-origin')) ||
        url.search
      )
        return error(403, 'Use this workspace to submit changes.');
      if (logout) {
        this.users.logout(session);
        return redirect('/login', '');
      }
      if (req.headers.get('content-type') !== 'application/json')
        return error(415, 'Expected JSON.');
      const input: unknown = await req.json().catch(() => null);
      if (path === '/account/code' || path === '/account/verify') {
        const parsed = z
          .strictObject({
            email: z.string().check(z.maxLength(254)),
            code: z.optional(z.string().check(z.maxLength(64))),
          })
          .safeParse(input);
        if (!parsed.success) return error(400, 'Enter your email and code.');
        const email = parsed.data.email.trim().toLowerCase();
        if (path === '/account/code') {
          // Uniform response. Never put the code in URLs, responses or request logs.
          await this.users
            .request(email, at)
            .catch(() => console.warn('Sign-in mail handoff failed.'));
          return Response.json({ sent: true });
        }
        const token = this.users.verify(email, parsed.data.code ?? '', at);
        return token
          ? Response.json({ ok: true }, { headers: { 'Set-Cookie': header(token) } })
          : error(401, 'That code is invalid or expired. Request a new code.');
      }
      if (!owner) return error(401, 'Sign in again.');
      if (req.headers.get('x-riscontro-session') !== csrf(session + owner.id))
        return error(403, 'Workspace changed. Reload this page.');
      if (
        path === '/account/tools' ||
        (path === '/account/totals' &&
          [
            'audit',
            'import',
            'package-history',
            'repair',
            'content-import',
            'content-names-save',
          ].includes(String((input as { action?: unknown })?.action)))
      ) {
        try {
          return Response.json(
            await command(
              this.root,
              this.users,
              owner,
              this.origin,
              createHash('sha256').update(session).digest('hex'),
              now,
              input,
              this.fetcher,
            ),
          );
        } catch (e) {
          const requested = (input as { action?: unknown })?.action;
          // These messages are ours and tell the owner what to correct.
          if (
            e instanceof RiscontroError &&
            (contentAction(requested) ||
              requested === 'key' ||
              requested === 'ga-property' ||
              (requested === 'create' && e.code === 'CONFIG'))
          )
            return error(400, e.message);
          if (
            e instanceof RiscontroError &&
            e.code === 'SCHEMA' &&
            e.message === 'Preview changed.'
          )
            return error(409, 'These readings changed. Preview the file again.');
          if (
            e instanceof RiscontroError &&
            ['SCHEMA', 'CONFIG', 'ROW_LIMIT'].includes(e.code) &&
            (input as { action?: unknown })?.action === 'package-history'
          )
            return error(
              400,
              'Check the package name, daily counts, file format and completed dates in the available range.',
            );
          if (e instanceof RiscontroError && e.message === 'Too many daily readings to export.')
            return error(
              413,
              'This workspace exceeds the 30,000 reading export limit. No partial archive was created.',
            );
          if (e instanceof RiscontroError && e.message === 'Gap changed.')
            return error(
              409,
              'This date is no longer missing or available. Reopen the report before trying again.',
            );
          if (e instanceof RiscontroError && e.code === 'SCHEMA')
            return error(400, 'Check the selection, account permissions and data format.');
          if (e instanceof RiscontroError && e.code === 'CONFLICT')
            return error(409, 'Your data changed. Review the numbers again.');
          return error(503, 'Could not complete this action. Check the connection and try again.');
        }
      }
      if (path === '/account/setup')
        await provision(
          this.root,
          this.users,
          owner,
          await withChannels(this.users, owner.id, input, now, this.fetcher),
          now,
        );
      else if (path === '/account/discovery' && owner.kind === 'website') {
        if (reportingPrefs(this.users, owner.id).stop)
          return error(409, 'Allow connections in Settings first.');
        if (!setDiscovery(this.users, owner, input))
          return error(409, 'This connection changed. Reload your workspace.');
      } else if (
        path === '/account/landing' &&
        owner.kind === 'website' &&
        owner.source === 'cloudflare'
      ) {
        try {
          if (!(await saveLanding(join(this.root, owner.id), input)))
            return error(
              409,
              'Use a different channel and page for each link. You can follow up to three.',
            );
        } catch (e) {
          if (e instanceof RiscontroError && e.code === 'SCHEMA')
            return error(
              400,
              'Use just a page path such as /local. Leave out links, query strings and personal details.',
            );
          throw e;
        }
      } else if (path === '/account/checkin')
        await saveCheckin(join(this.root, owner.id), owner, input, now);
      else if (path === '/account/target')
        await saveTarget(join(this.root, owner.id), owner, input);
      else if (path === '/account/action' && owner.kind === 'website') {
        const command = z
          .union([
            z.strictObject({ track: z.string().check(z.regex(/^[a-f0-9]{64}$/)) }),
            z.strictObject({ clear: z.string().check(z.maxLength(64)) }),
            z.strictObject({
              finish: z.string().check(z.maxLength(64)),
              expected: z.int().check(z.gte(0)),
            }),
          ])
          .safeParse(input);
        if (!command.success) return error(400, 'Choose an action from this week’s review.');
        const dir = join(this.root, owner.id);
        const choice = command.data;
        try {
          if ('clear' in choice) await transaction(dir, true, (db) => changeChoice(db!, choice));
          else {
            const review = await summary(
              dir,
              owner,
              this.users.invites.get(owner.email)?.cloudflare,
              now,
              this.users,
            );
            if ('finish' in choice) {
              const { check } = review;
              if (
                !check ||
                check.status !== 'ready' ||
                check.id !== choice.finish ||
                check.value !== choice.expected
              )
                return error(409, 'This result changed. Reload your review before saving.');
              await transaction(dir, true, (db) => finishReview(db!, check, check.value));
              return Response.json({ saved: true });
            }
            const track = review.choices.find((c) => c.key === choice.track);
            if (!track) return error(409, 'This suggestion changed. Reload your review.');
            await transaction(dir, true, (db) =>
              changeChoice(db!, { track, baseline: review.window.from, now }),
            );
            if (track.measure === 'searchPage')
              snapshot(this.users, owner.id, 'tracked-path', track.path);
          }
        } catch (e) {
          if (e instanceof RiscontroError && e.code === 'CONFLICT')
            return error(409, 'Your tracked change has been updated. Reload the page.');
          throw e;
        }
      } else if (path === '/account/weeks') {
        try {
          return Response.json(await importWeeks(join(this.root, owner.id), owner, input, now));
        } catch (e) {
          if (e instanceof RiscontroError && e.code === 'CONFLICT')
            return error(409, 'Your weeks have changed. Preview the file again before importing.');
          throw e;
        }
      } else if (path === '/account/preferences' && owner.kind) {
        const p = prefs.safeParse(input);
        if (!p.success || (owner.source === 'manual' && p.data.alerts))
          return error(400, 'Choose your email preferences.');
        this.users.db
          .prepare(
            "UPDATE owners SET weekly=?,alerts=?,paused=?,due=CASE WHEN (paused=1 AND ?=0) OR (source='manual' AND weekly<>?) THEN 0 ELSE due END WHERE id=?",
          )
          .run(
            +p.data.weekly,
            +p.data.alerts,
            +p.data.paused,
            +p.data.paused,
            +p.data.weekly,
            owner.id,
          );
      } else return error(404, 'Unknown action.');
      return Response.json({ saved: true });
    }
    if (req.method !== 'GET') return error(405, 'Unsupported method.');
    if (path === '/health') return Response.json({ ok: true });
    const token = path.match(/^\/p\/([A-Za-z0-9_-]{22})$/)?.[1];
    if (token) return webPage(publicPage(this.users, token, now));
    if (isHostedAsset(path)) return packedAsset(path, req);
    if (path === '/login' || path === '/account' || path === '/account/google-return')
      return packedAsset('/hosted.html', req);
    if (path === '/account/me') {
      if (!owner)
        return Response.json({
          signedIn: false,
          ...(this.users.services.signupLimit ? { signup: true } : {}),
        });
      recordVisit(this.users, owner.id, 'workspace', now);
      return this.profile(owner, now, session);
    }
    if (path === '/account/page' && owner?.kind)
      return webPage(pagePreview(this.users, owner.id, now));
    if (!owner) return path.startsWith('/api/') ? error(401, 'Sign in again.') : redirect('/login');
    if (!owner.kind || owner.source === 'manual')
      return path.startsWith('/api/') ? error(404, 'No connected source.') : redirect('/account');
    if (path.startsWith('/mcp') || path.startsWith('/login')) return error(404, 'Unknown page.');
    let installation: Awaited<ReturnType<typeof openInstallation>> | undefined;
    try {
      return await handle(req, {
        access: async () => this.users.owner(session, now.getTime())?.id === owner.id,
        apiToken: '',
        secrets: {},
        asset: dashboardAsset,
        now: () => now,
        loadData: async () => {
          installation = await openInstallation(join(this.root, owner.id));
          checkGrant(installation.config, owner, this.users.invites.get(owner.email)?.cloudflare);
          return installation;
        },
      });
    } finally {
      installation?.store.driver.close?.();
    }
  }
  /** Opened from the weekly email without a session. Reading never changes anything,
   * because mail programs open links on their own. */
  private async week(req: Request, url: URL, token: string, now: Date) {
    if (url.search) return error(403, 'Unknown page.');
    if (req.method === 'POST') {
      const site = req.headers.get('sec-fetch-site');
      if ((site && site !== 'same-origin') || !this.sameOrigin(req, site))
        return error(403, 'Use the page itself to submit changes.');
      if (req.headers.get('content-type') !== 'application/x-www-form-urlencoded')
        return error(415, 'Expected a form.');
      const form = new URLSearchParams(await req.text());
      const saved = await weekAnswer(this.root, this.users, token, form, now);
      if (saved) return redirect(url.pathname);
      if (saved === false) return error(400, 'Enter a whole number.');
    } else if (req.method !== 'GET') return error(405, 'Unsupported method.');
    const html = await weekPage(this.root, this.users, token, now);
    return html
      ? webPage(html)
      : new Response('This link has expired. Open your workspace at ' + this.origin + '/account', {
          status: 404,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
  }
  /** Our pages send no referrer, so browsers name the origin "null". The address itself is
   * the secret, and an older browser that sends no Sec-Fetch-Site may still use it. */
  private sameOrigin(req: Request, site: string | null) {
    const origin = req.headers.get('origin');
    return origin === this.origin || (origin === 'null' && (!site || site === 'same-origin'));
  }
  private async profile(owner: Owner, now: Date, session: string) {
    const { email, kind, goal, host, source, state, checked, weekly, paused, alerts } = owner;
    const grant = this.users.invites.get(email)?.cloudflare;
    // Keep pause and email controls available even if a source grant is withdrawn.
    const review = kind
      ? await summary(join(this.root, owner.id), owner, grant, now, this.users).catch(() => null)
      : undefined;
    return Response.json({
      signedIn: true,
      csrf: csrf(session + owner.id),
      email: this.users.address(owner.id),
      portal: kind ? await portal(this.root, this.users, owner, now) : undefined,
      platforms: platformChoices,
      youtubeHandles: !!this.users.services.youtubeKey,
      kind,
      goal,
      host,
      source,
      state,
      checked,
      weekly: !!weekly,
      paused: !!paused,
      alerts: !!alerts,
      pilot: !!this.users.services.pilot,
      availableSite: grant?.host,
      discovery: kind === 'website' ? discoveryStatus(this.users, owner) : undefined,
      review,
    });
  }
}
