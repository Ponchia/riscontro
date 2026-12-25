// Reads one booking, form or sales service with a real key and shows what our reader
// makes of it. The key comes from standard input, so it is in no command history:
//
//   printf '{"key":"%s"}' "$KEY" | node scripts/try-source.mjs calcom
//
// Prints daily counts and the shape of each answer. Contents are never printed or saved.
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { isOutcomeSource, outcomes } from '../dist/hosted/outcomes.js';
import { grantFor } from '../dist/hosted/vault.js';
import { lines, shape } from './answer-shape.mjs';

/** Free test environments. The product itself only reads the real ones. */
const sandboxes = {
  polar: ['api.polar.sh', 'sandbox-api.polar.sh'],
  paddle: ['api.paddle.com', 'sandbox-api.paddle.com'],
};
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    sandbox: { type: 'boolean', default: false },
    recent: { type: 'boolean', default: false },
    link: { type: 'string', multiple: true, default: [] },
  },
});
const [source] = positionals;
if (!source || !isOutcomeSource(source) || (values.sandbox && !sandboxes[source])) {
  console.error(
    'Usage: node scripts/try-source.mjs SOURCE [--recent] [--link NAME] [--sandbox] < key.json\n' +
      '--recent reads yesterday and today. --sandbox works for polar and paddle.',
  );
  process.exit(2);
}
const grant = grantFor(source, JSON.parse(await text(process.stdin)), null);
const answers = new Map();
const fetcher = async (input, init) => {
  const url = new URL(String(input));
  if (values.sandbox && url.hostname === sandboxes[source][0]) url.hostname = sandboxes[source][1];
  const response = await fetch(url, init);
  const route = url.pathname.replace(/\/[^/]*\d[^/]*/g, '/*');
  console.log(`${init?.method ?? 'GET'} ${route} ${response.status}`);
  if (response.ok)
    try {
      answers.set(route, shape(await response.clone().json(), answers.get(route)));
    } catch {
      console.log('  This answer is not JSON.');
    }
  return response;
};
try {
  const result = await outcomes(
    source,
    grant,
    new Date(),
    fetcher,
    new Set(values.link),
    values.recent,
  );
  console.log('\nCounts');
  for (const { day, count } of result.rows) if (count) console.log(`  ${day}  ${count}`);
  console.log('  Total ' + result.rows.reduce((sum, row) => sum + row.count, 0));
  console.log('  Link names: ' + (result.links ? 'read' : 'not read'));
  for (const row of result.links?.rows ?? []) console.log(`  ${row.day}  ${row.tag}  ${row.count}`);
  for (const [name, day] of result.tests) console.log(`  Test ${name} came back on ${day}`);
} catch (error) {
  console.log('\nThe reader stopped: ' + (error instanceof Error ? error.message : 'unknown'));
  process.exitCode = 1;
}
for (const [route, found] of answers) {
  console.log('\nShape of ' + route);
  for (const line of lines(found)) console.log('  ' + line);
}
