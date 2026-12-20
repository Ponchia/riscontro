import { createHash, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import type { Accounts, Owner, GoogleAccess } from './accounts.js';
import type { Fetcher } from '../http.js';
import { object, text, array } from '../validation.js';
import { invariant } from '../errors.js';
import { form, remote } from './remote.js';

const digest = (s: string) => createHash('sha256').update(s).digest();
const random = () => randomBytes(32).toString('base64url');
const scope = 'https://www.googleapis.com/auth/webmasters.readonly';
export function searchGrant(users: Accounts, owner: Owner): GoogleAccess | undefined {
  const original = users.invites.get(owner.email)?.search;
  const row = users.db
    .prepare('SELECT token,client FROM authorizations WHERE workspace=?')
    .get(owner.id);
  if (!row) return original?.host === owner.host ? original : undefined;
  const google = users.services.google;
  if (!google || !owner.host || google.clientId !== row.client) return;
  try {
    const blob = Buffer.from(String(row.token), 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', digest(google.vaultKey), blob.subarray(0, 12));
    decipher.setAuthTag(blob.subarray(12, 28));
    decipher.setAAD(Buffer.from(owner.id + '|' + owner.host));
    const refreshToken = Buffer.concat([
      decipher.update(blob.subarray(28)),
      decipher.final(),
    ]).toString('utf8');
    return {
      host: owner.host,
      clientId: google.clientId,
      clientSecret: google.clientSecret,
      refreshToken,
    };
  } catch {
    return;
  }
}
export function beginGoogle(
  users: Accounts,
  owner: Owner,
  origin: string,
  session: string,
  now: Date,
) {
  const google = users.services.google;
  invariant(
    google && owner.host && owner.kind === 'website' && users.spend(owner.id, 'google', +now, 12),
    'Google authorization unavailable.',
  );
  const state = random(),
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
      code_challenge: digest(verifier).toString('base64url'),
      code_challenge_method: 'S256',
    })
  );
}
export async function finishGoogle(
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
    google && owner.host && owner.kind === 'website' && code.length > 0 && code.length < 2048,
    'Invalid connection.',
  );
  const pending = users.db
    .prepare(
      'SELECT verifier FROM consent WHERE workspace=? AND state=? AND session=? AND issued>? AND verifier IS NOT NULL',
    )
    .get(owner.id, state, session, +now - 600000);
  invariant(pending, 'Expired consent.');
  users.db.prepare('UPDATE consent SET verifier=NULL WHERE workspace=?').run(owner.id);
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
  const access = text(token.access_token),
    refresh = text(token.refresh_token);
  const response = object(
    await remote(fetcher, 'https://www.googleapis.com/webmasters/v3/sites', {
      headers: { Authorization: 'Bearer ' + access },
    }),
  );
  invariant(
    array(response.siteEntry).some((r) => {
      const site = object(r);
      return (
        site.siteUrl === 'https://' + owner.host + '/' &&
        ['siteOwner', 'siteFullUser', 'siteRestrictedUser'].includes(String(site.permissionLevel))
      );
    }),
    'Required property missing.',
  );
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', digest(google.vaultKey), iv);
  cipher.setAAD(Buffer.from(owner.id + '|' + owner.host));
  const ciphertext = Buffer.concat([cipher.update(refresh), cipher.final()]);
  invariant(
    users.active(owner.id) &&
      users.db
        .prepare('SELECT 1 FROM owners WHERE id=? AND session=?')
        .get(users.primary(owner.id), session),
    'Sign in again.',
  );
  invariant(
    users.db
      .prepare('DELETE FROM consent WHERE workspace=? AND state=? AND session=?')
      .run(owner.id, state, session).changes,
    'Consent was withdrawn.',
  );
  users.db
    .prepare('INSERT OR REPLACE INTO authorizations VALUES(?,?,?)')
    .run(
      owner.id,
      Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url'),
      google.clientId,
    );
}
export async function revokeGoogle(users: Accounts, owner: Owner, fetcher?: Fetcher) {
  const grant = searchGrant(users, owner);
  invariant(
    grant && users.db.prepare('SELECT 1 FROM authorizations WHERE workspace=?').get(owner.id),
    'No personal Google grant.',
  );
  await remote(
    fetcher,
    'https://oauth2.googleapis.com/revoke',
    form({ token: grant.refreshToken }),
    true,
  );
  users.db.prepare('DELETE FROM authorizations WHERE workspace=?').run(owner.id);
}
