import { createHash, randomBytes } from 'node:crypto';
import type { Accounts, Owner } from './accounts.js';
import type { Fetcher } from '../http.js';
import { array, object, text } from '../validation.js';
import { RiscontroError, invariant } from '../errors.js';
import { form, remote } from './remote.js';
import { readSnapshot, snapshot } from './signals.js';
import { seal, storeGrant, unseal } from './vault.js';

// A separate consent from Search Console. Revoking one keeps the other.
const scope = 'https://www.googleapis.com/auth/analytics.readonly';
const pendingName = 'ga4-consent';
type Pending = { token: string; properties: { id: string; name: string }[] };
const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
const random = () => randomBytes(32).toString('base64url');

export function beginAnalytics(
  users: Accounts,
  owner: Owner,
  origin: string,
  session: string,
  now: Date,
) {
  const google = users.services.google;
  invariant(
    google && owner.kind === 'website' && users.spend(owner.id, 'google', +now, 12),
    'Google authorization unavailable.',
  );
  const state = 'ga4.' + random(),
    verifier = random();
  users.db
    .prepare('INSERT OR REPLACE INTO consent VALUES(?,?,?,?,?)')
    .run(owner.id, state, session, +now, verifier);
  return (
    'https://accounts.google.com/o/oauth2/v2/auth?' +
    new URLSearchParams({
      client_id: google.clientId,
      redirect_uri: origin + '/account/google-return',
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      scope,
      state,
      code_challenge: digest(verifier),
      code_challenge_method: 'S256',
    })
  );
}
export async function finishAnalytics(
  users: Accounts,
  owner: Owner,
  origin: string,
  session: string,
  now: Date,
  code: string,
  state: string,
  fetcher?: Fetcher,
) {
  const google = users.services.google;
  invariant(
    google && owner.kind === 'website' && code.length > 0 && code.length < 2048,
    'Invalid connection.',
  );
  const pending = users.db
    .prepare(
      'DELETE FROM consent WHERE workspace=? AND state=? AND session=? AND issued>? RETURNING verifier',
    )
    .get(owner.id, state, session, +now - 600000);
  invariant(pending?.verifier, 'Expired consent.');
  const token = object(
    await remote(
      fetcher,
      'https://oauth2.googleapis.com/token',
      form({
        client_id: google.clientId,
        client_secret: google.clientSecret,
        code,
        redirect_uri: origin + '/account/google-return',
        grant_type: 'authorization_code',
        code_verifier: String(pending.verifier),
      }),
    ),
  );
  invariant(token.scope === scope, 'Unexpected scope.');
  const data = object(
    await remote(
      fetcher,
      'https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200',
      { headers: { Authorization: 'Bearer ' + text(token.access_token) } },
    ),
  );
  const properties = array(data.accountSummaries ?? [])
    .flatMap((row) => array(object(row).propertySummaries ?? []))
    .slice(0, 50)
    .map((row) => {
      const property = object(row);
      const id = /^properties\/(\d{1,20})$/.exec(text(property.property))?.[1];
      invariant(id, 'Unexpected property.');
      return { id, name: text(property.displayName).slice(0, 100) };
    });
  invariant(properties.length, 'No Google Analytics property found.');
  invariant(
    users.active(owner.id) &&
      users.db
        .prepare('SELECT 1 FROM owners WHERE id=? AND session=?')
        .get(users.primary(owner.id), session),
    'Sign in again.',
  );
  snapshot(users, owner.id, pendingName, {
    token: seal(users, owner.id + '|' + pendingName, text(token.refresh_token)),
    properties,
  });
}
export function pendingProperties(users: Accounts, owner: Owner) {
  return readSnapshot<Pending>(users, owner.id, pendingName)?.properties;
}
export function chooseProperty(users: Accounts, owner: Owner, id: string) {
  const pending = readSnapshot<Pending>(users, owner.id, pendingName);
  const google = users.services.google;
  const refreshToken = pending && unseal(users, owner.id + '|' + pendingName, pending.token);
  if (!google || !refreshToken || !pending.properties.some((p) => p.id === id))
    throw new RiscontroError('CONFIG', 'Connect Google Analytics again and choose a property.');
  storeGrant(users, owner, 'ga4', {
    ga4: {
      property: id,
      clientId: google.clientId,
      clientSecret: google.clientSecret,
      refreshToken,
    },
  });
  users.db
    .prepare('DELETE FROM snapshots WHERE workspace=? AND source=?')
    .run(owner.id, pendingName);
}
