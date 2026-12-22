import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { integrations, keyState, testLabel, testText } from '../src/integrations.js';
import { ownKeys } from '../src/hosted/vault.js';

const cells = (line: string) => line.split('|').map((cell) => cell.trim());

test('the integration page states exactly what the code records', () => {
  const page = readFileSync(new URL('../docs/integrations.md', import.meta.url), 'utf8');
  const section = page.split('## States')[1]!.split('## Change a state')[0]!;
  const documented = section
    .split('\n')
    .filter((line) => /^\| (?!Integration|-)/.test(line))
    .map((line) => cells(line).slice(1, 5));
  assert.deepEqual(
    documented,
    integrations().map((i) => [i.name, testLabel[i.level], i.checked ?? '', i.note ?? '']),
  );
});

test('only a dated real check counts as tested', () => {
  for (const i of integrations()) {
    assert.equal(i.level !== 'untested', !!i.checked, i.id);
    if (i.checked) assert.match(i.checked, /^20\d\d-\d\d-\d\d$/);
    if (i.level === 'light') assert.ok(i.note, i.id + ' must say what is missing');
  }
});

test('every key an owner can connect says how far it was tested', () => {
  for (const id of ownKeys.filter((k) => k !== 'mailchimp')) assert.ok(keyState(id), id);
  assert.match(testText({ level: 'untested' }), /^Not tested with a real account yet\./);
});
