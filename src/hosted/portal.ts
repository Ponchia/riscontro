import { acquisition, insights, portfolio, changeMilestone } from './insights.js';
import { packageHistory } from './packages.js';
import { join } from 'node:path';
import { hasWeeks, type Accounts, type Owner } from './accounts.js';
import { invariant } from '../errors.js';
import { object, text } from '../validation.js';
import { addDays, day, dateInZone } from '../time.js';
import type { Fetcher } from '../http.js';
import {
  archive,
  createSpace,
  identity,
  limit,
  pair,
  paired,
  selectSpace,
  share,
  sharedReports,
  spaces,
  stopAll,
} from './membership.js';
import {
  availableSources,
  campaign,
  campaigns,
  chooseSource,
  hideItem,
  registerProject,
  projectInfo,
  acceptAudit,
} from './sources.js';
import {
  batch,
  feeds,
  optionsFor,
  prefs,
  readSnapshot,
  snapshot,
  signals,
  sourceWeeks,
  mappings,
  months,
  eligibleField,
} from './signals.js';
import { beginGoogle, finishGoogle, revokeGoogle, searchGrant } from './oauth.js';
import { discoveryWeeks } from './google.js';
import { analytics } from './providers.js';
import { parseConfig } from '../config.js';
import { setDiscovery } from './discovery.js';
import { paymentLink } from './hooks.js';
import { gaReport } from './providers.js';
import { contentAction, contentCommand, withChannels } from './content.js';
import { isOutcomeSource, outcomeSources } from './outcomes.js';
import { canStore, ownKeys, removeKey, savedKeys, saveKey, toolsFor } from './vault.js';
import { isPaymentSource, paymentSources } from './payments.js';
import { keyState, testText } from '../integrations.js';
import { beginAnalytics, chooseProperty, finishAnalytics, pendingProperties } from './ga-oauth.js';
import { dailyStart, firstReviewDay, importWeeks } from './history.js';

export async function portal(root: string, users: Accounts, owner: Owner, now: Date) {
  const id = owner.id,
    db = users.db;
  await registerProject(join(root, id), users, owner);
  const settings = prefs(users, id);
  const viewers = db
    .prepare('SELECT viewer FROM shares WHERE workspace=?')
    .all(id)
    .map((v) => users.address(String(v.viewer)));
  return {
    id,
    settings,
    feeds,
    earliestDaily: dailyStart(now),
    project: projectInfo(users, owner),
    viewers,
    spaces: spaces(users, owner),
    max: limit(users, owner),
    paid: users.paid(id),
    billing: !!users.services.billing,
    google: !!users.services.google && owner.kind === 'website',
    personalGoogle: !!db.prepare('SELECT 1 FROM authorizations WHERE workspace=?').get(id),
    keys: canStore(users)
      ? {
          available: ownKeys.filter(
            (k) => k !== 'mailchimp' && (owner.host || !['plausible', 'umami'].includes(k)),
          ),
          states: Object.fromEntries(
            ownKeys.flatMap((k) => {
              const state = keyState(k);
              return state ? [[k, testText(state)]] : [];
            }),
          ),
          saved: savedKeys(users, id),
          calls: [...paymentSources],
        }
      : undefined,
    googleAnalytics:
      users.services.google && owner.kind === 'website'
        ? { pending: pendingProperties(users, owner) }
        : undefined,
    slack: !!toolsFor(users, owner).slack,
    reports: availableSources(users, owner, now).filter((r) => r.source !== 'digest'),
    campaigns: campaigns(users, owner),
    signals: signals(users, owner, now),
    mappings: mappings(users, id),
    pair: await paired(root, users, owner, readSnapshot<string>(users, id, 'pair') ?? '', now),
    usage: db
      .prepare('SELECT kind,count FROM quotas WHERE id=? AND day=? ORDER BY kind LIMIT 16')
      .all(id, dateInZone(now)),
  };
}

/** A booking, form or shop account that counts the owner's own goal fills blank
 * weeks from now on. Typed weeks and an earlier choice of source stay. */
function fillFrom(users: Accounts, owner: Owner, source: string, now: Date) {
  if (!isOutcomeSource(source) || !hasWeeks(owner)) return false;
  const { metric } = outcomeSources[source];
  const field = eligibleField(owner, source, metric);
  if (!field || mappings(users, owner.id).some((mapping) => mapping.field === field)) return false;
  users.db
    .prepare('INSERT INTO mappings VALUES(?,?,?,?,?,?)')
    .run(owner.id, field, source, metric, '', firstReviewDay(now));
  users.db
    .prepare(
      "INSERT INTO jobs(workspace,source,enabled,due) VALUES(?,'fill',1,?) ON CONFLICT(workspace,source) DO UPDATE SET enabled=1",
    )
    .run(owner.id, +now + 86400000);
  return true;
}
export async function command(
  root: string,
  users: Accounts,
  owner: Owner,
  origin: string,
  session: string,
  now: Date,
  input: unknown,
  fetcher?: Fetcher,
) {
  const data = object(input);
  const id = owner.id,
    db = users.db;
  const action = text(data.action);
  const value = data.value;
  if (action === 'shared') return { reports: await sharedReports(root, users, owner, now) };
  if (action === 'identity') return identity(users, owner, value, now);
  invariant(owner.kind, 'Set up a workspace.');
  if (contentAction(action)) return contentCommand(users, owner, action, value, now, fetcher);
  switch (action) {
    case 'portfolio':
      return portfolio(root, users, owner, now);
    case 'acquisition':
      return acquisition(users, owner, now);
    case 'trends':
      return insights(root, users, owner, now);
    case 'focus': {
      const key = typeof value === 'string' ? value : null;
      invariant(
        key !== null &&
          (!key || (await insights(root, users, owner, now)).rows.some((row) => row.key === key)),
        'Select an available measure.',
      );
      snapshot(users, id, 'focus', key);
      break;
    }
    case 'milestone':
      changeMilestone(users, id, now, value);
      break;
    case 'package-history':
      return packageHistory(root, users, owner, now, session, value);
    case 'months':
      return {
        rows: months(users, id, now),
        edits: db
          .prepare(
            'SELECT source,metric,day,tag,prior,revision FROM edits WHERE workspace=? ORDER BY revision DESC LIMIT 50',
          )
          .all(id),
      };
    case 'unmap':
      db.prepare('DELETE FROM mappings WHERE workspace=? AND field=?').run(id, text(value));
      break;
    case 'map': {
      const v = object(value),
        starts = day(text(v.starts)),
        source = text(v.source),
        metric = text(v.metric),
        tag = text(v.tag);
      const field = eligibleField(owner, source, metric);
      invariant(
        hasWeeks(owner) &&
          field &&
          new Date(starts + 'T00:00Z').getUTCDay() === 1 &&
          starts >= firstReviewDay(now) &&
          starts <= dateInZone(now) &&
          db
            .prepare('SELECT 1 FROM daily WHERE workspace=? AND source=? AND metric=? AND tag=?')
            .get(id, source, metric, tag),
        'Choose a valid source and Monday.',
      );
      db.prepare('INSERT OR REPLACE INTO mappings VALUES(?,?,?,?,?,?)').run(
        id,
        field,
        source,
        metric,
        tag,
        starts,
      );
      db.prepare(
        "INSERT INTO jobs(workspace,source,enabled,due) VALUES(?,'fill',1,0) ON CONFLICT(workspace,source) DO UPDATE SET enabled=1,due=0",
      ).run(id);
      break;
    }
    case 'create':
      await createSpace(
        root,
        users,
        owner,
        await withChannels(users, id, value, now, fetcher),
        now,
      );
      break;
    case 'switch':
      selectSpace(users, owner, text(value));
      break;
    case 'pair':
      pair(users, owner, text(value));
      break;
    case 'share':
    case 'unshare':
      share(users, owner, text(value), action === 'unshare');
      break;
    case 'stop':
      stopAll(users, id);
      break;
    case 'allow':
      db.prepare('UPDATE links SET stop=0 WHERE workspace=?').run(id);
      break;
    case 'export':
      return archive(root, users, owner, now);
    case 'billing':
      return { url: await paymentLink(users, owner, origin, now, fetcher) };
    case 'options':
      optionsFor(users, id, value);
      break;
    case 'connect':
      chooseSource(users, owner, value, now);
      break;
    case 'hide':
      hideItem(users, owner, value, now);
      break;
    case 'campaign':
      campaign(users, owner, value);
      break;
    case 'audit':
      acceptAudit(users, owner, value, now);
      break;
    case 'repair': {
      const result = batch(users, owner, value, now, 'repair');
      return result.applied
        ? { saved: result.changes.length }
        : { fingerprint: result.fingerprint };
    }
    case 'import': {
      const review = batch(users, owner, value, now);
      // The browser already holds every normalized reading. Preserve order
      // and the full review fingerprint without echoing the file twice.
      if (data.compact !== true) return review;
      return review.applied
        ? { applied: true }
        : {
            fingerprint: review.fingerprint,
            previous: review.changes.map((c) => c.previous),
          };
    }
    case 'key': {
      invariant(!prefs(users, id).stop, 'Resume connections first.');
      const { source, ...fields } = object(value);
      await saveKey(users, owner, text(source), fields, now, fetcher);
      // These call us. There is nothing to ask for, so no check is planned.
      if (isPaymentSource(text(source))) return { saved: true, waits: true };
      if (source !== 'slack') chooseSource(users, owner, { source, enabled: true }, now);
      return { saved: true, fills: fillFrom(users, owner, text(source), now) };
    }
    case 'forget-key':
      removeKey(users, owner, text(value));
      break;
    case 'ga-connect':
      invariant(!prefs(users, id).stop, 'Resume connections first.');
      return { url: beginAnalytics(users, owner, origin, session, now) };
    case 'ga-property':
      chooseProperty(users, owner, text(value));
      chooseSource(users, owner, { source: 'ga4', enabled: true }, now);
      break;
    case 'google':
      invariant(!prefs(users, id).stop, 'Resume connections first.');
      return { url: beginGoogle(users, owner, origin, session, now) };
    case 'search-preview': {
      const grant = searchGrant(users, owner);
      invariant(
        grant && users.spend(id, 'preview', +now, 4) && !prefs(users, id).stop,
        'Search unavailable.',
      );
      return { weeks: await discoveryWeeks(grant, now, fetcher) };
    }
    case 'history': {
      const request = object(value),
        from = day(text(request.from)),
        to = day(text(request.to)),
        today = dateInZone(now);
      const source = text(request.source);
      const grant = toolsFor(users, owner).analytics?.find(
        (g) => parseConfig(g.config).resources[0]?.provider === source,
      );
      invariant(
        grant &&
          owner.host &&
          from <= to &&
          to < today &&
          from >= dailyStart(now) &&
          to <= addDays(from, source === 'matomo' ? 1 : 27) &&
          users.spend(id, 'history', +now, 16) &&
          !prefs(users, id).stop,
        'Check dates and provider.',
      );
      const rows = await analytics(grant, owner.host, { from, to }, now, fetcher);
      if (!rows.length) return { empty: true };
      return batch(users, owner, { rows, confirm: request.confirm }, now);
    }
    case 'consent': {
      const v = object(value);
      if (text(v.state).startsWith('ga4.')) {
        await finishAnalytics(
          users,
          owner,
          origin,
          session,
          now,
          text(v.code),
          text(v.state),
          fetcher,
        );
        return { analytics: true };
      }
      await finishGoogle(users, owner, origin, session, now, text(v.code), text(v.state), fetcher);
      setDiscovery(users, owner, { source: 'search', enabled: false });
      break;
    }
    case 'revoke': {
      setDiscovery(users, owner, { source: 'search', enabled: false });
      await revokeGoogle(users, owner, fetcher);
      break;
    }
    case 'ga-history': {
      const request = object(value),
        from = day(text(request.from)),
        to = day(text(request.to)),
        today = dateInZone(now);
      const ga = toolsFor(users, owner).ga4;
      invariant(
        ga &&
          owner.host &&
          from <= to &&
          to < today &&
          from >= dailyStart(now) &&
          to <= addDays(from, 27) &&
          users.spend(id, 'gaHistory', +now, 30) &&
          !prefs(users, id).stop,
        'Choose up to 28 complete days.',
      );
      const { rows } = await gaReport(ga, { from, to }, fetcher);
      if (!rows.length) return { empty: true };
      return batch(users, owner, { rows, confirm: request.confirm }, now);
    }
    case 'week': {
      const v = object(value),
        from = day(text(v.from)),
        source = text(v.source),
        metric = text(v.metric),
        tag = v.tag ? text(v.tag) : '';
      const field = eligibleField(owner, source, metric);
      invariant(field, 'Choose a comparable weekly measure.');
      const outcome = field === 'outcomes',
        visits = field === 'visits';
      const count =
        sourceWeeks(users, id, from, addDays(from, 6), source, metric, tag)[0]?.total ?? null;
      invariant(count !== null, 'This measure needs seven complete dates.');
      return importWeeks(
        join(root, id),
        owner,
        {
          weeks: [{ from, outcomes: outcome ? count : null, visits: visits ? count : null }],
          confirm: v.confirm,
        },
        now,
      );
    }
    default:
      invariant(false, 'Unknown action.');
  }
  return { saved: true };
}
