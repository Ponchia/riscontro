import { writeFile } from 'node:fs/promises';
import { privateJson } from './private-input.js';
import { RiscontroError } from './errors.js';
import {
  parseVisibilitySuite,
  visibilityTemplate,
  visibilityReport,
  promptfooConfig,
} from './visibility.js';

export async function visibilityCli(
  action: string | undefined,
  options: { suite?: string; session?: string; input?: string; out?: string },
): Promise<number> {
  if (!['template', 'report', 'promptfoo'].includes(action ?? ''))
    throw new RiscontroError('CONFIG', 'Choose visibility template, report or promptfoo.');
  const suite = parseVisibilitySuite(await privateJson(options.suite, 1024 * 1024));
  const result =
    action === 'template'
      ? await visibilityTemplate(suite, await privateJson(options.session, 16384))
      : action === 'report'
        ? await visibilityReport(suite, await privateJson(options.input))
        : await promptfooConfig(suite);
  const encoded = JSON.stringify(result, null, 2) + '\n';
  if (options.out) {
    await writeFile(options.out, encoded, { flag: 'wx', mode: 0o600 });
    console.log('Private visibility output written without overwriting any existing file.');
  } else console.log(encoded);
  return 0;
}
