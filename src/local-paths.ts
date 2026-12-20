import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { RiscontroError } from './errors.js';

// Resolve one file at a time. An unrelated demo or an empty directory must
// never hide an existing database. Permission and I/O errors propagate.
function choose(current: string, legacy: string, flag: string) {
  if (!lstatSync(legacy, { throwIfNoEntry: false })) return current;
  if (lstatSync(current, { throwIfNoEntry: false }))
    throw new RiscontroError(
      'CONFIG',
      'Both Riscontro and legacy Pulse files exist. Select one with ' + flag + '.',
    );
  return legacy;
}

export function localConfig() {
  return resolve(choose('riscontro.config.json', 'pulse.config.json', '--config'));
}

export function localDatabase(demo?: 'portfolio' | 'evidence') {
  if (!demo) return resolve(choose('.riscontro/riscontro.db', '.pulse/pulse.db', '--db'));
  const name = demo === 'evidence' ? 'demo-evidence.db' : 'demo.db';
  return resolve(choose('.riscontro/' + name, '.pulse/' + name, '--db'));
}
