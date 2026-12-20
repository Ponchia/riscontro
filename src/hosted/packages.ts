import { createHmac } from 'node:crypto';
import { join } from 'node:path';
import * as z from 'zod/mini';
import { openInstallation } from '../installation.js';
import { archiveTemplate, importHistory } from '../import-history.js';
import { addDays, dateInZone } from '../time.js';
import { invariant } from '../errors.js';
import { checkGrant } from './setup.js';
import { dailyStart, lastWeek } from './history.js';
import type { Accounts, Owner } from './accounts.js';

const request = z.strictObject({
  provider: z.enum(['npm', 'pypi']),
  format: z.enum(['csv', 'json']),
  data: z.optional(z.string().check(z.minLength(1), z.maxLength(98304))),
  confirm: z.optional(z.string().check(z.regex(/^[a-f0-9]{64}$/))),
});

export async function packageHistory(
  root: string,
  users: Accounts,
  owner: Owner,
  now: Date,
  session: string,
  input: unknown,
) {
  const parsed = request.safeParse(input);
  invariant(
    parsed.success && owner.source === 'public' && owner.kind === 'project',
    'Select a project package.',
  );
  const { provider, format, data, confirm } = parsed.data;
  invariant(users.spend(owner.id, 'packageHistory', +now, 48), 'Import limit.');
  const { store, config, databasePath } = await openInstallation(join(root, owner.id));
  try {
    checkGrant(config, owner);
  } finally {
    store.driver.close?.();
  }
  const resource = config.resources.find((r) => r.provider === provider);
  invariant(
    resource?.id === (provider === 'npm' ? 'package' : 'python'),
    'Unexpected package mapping.',
  );
  invariant(
    resource && config.resources.filter((r) => r.provider === provider).length === 1,
    'Unknown package.',
  );
  if (!data) {
    invariant(!confirm, 'Missing file.');
    const { from, to } = lastWeek(now);
    return {
      template: archiveTemplate(
        config,
        resource.id,
        undefined,
        now,
        format === 'csv' ? { format, from: addDays(from, -21), to } : { format },
      ),
    };
  }
  let inputFile: unknown = data;
  if (format === 'json') {
    try {
      inputFile = JSON.parse(data);
    } catch {
      invariant(false, 'Choose valid JSON.');
    }
  }
  let fingerprint = '';
  const apply = confirm !== undefined;
  const result = await importHistory(config, resource.id, inputFile, databasePath, apply, now, {
    format,
    failOnConflict: true,
    review(window, ordered, existing, differing) {
      const today = dateInZone(now);
      invariant(
        window.from >= dailyStart(now) && window.to < today,
        'Choose dates within the available history.',
      );
      const current = users.db
        .prepare(
          'SELECT COALESCE(s.child,o.id) chosen FROM owners o LEFT JOIN selected s ON s.parent=o.id WHERE o.id=? AND o.session=? AND o.expires>?',
        )
        .get(users.primary(owner.id), session, +now);
      invariant(current?.chosen === owner.id && users.active(owner.id), 'Workspace changed.');
      // Check the exact file and set of unpublished dates under the import lock.
      fingerprint = createHmac('sha256', session)
        .update(
          JSON.stringify([
            owner.id,
            provider,
            format,
            data,
            today,
            ordered.filter((d) => !existing.has(d)),
            differing,
          ]),
        )
        .digest('hex');
      if (apply) invariant(confirm === fingerprint && !differing.length, 'Preview changed.');
    },
  });
  return {
    ...result,
    confirm: apply || result.blocked || !result.newDays ? undefined : fingerprint,
  };
}
