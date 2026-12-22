import { RiscontroError } from './errors.js';
import { REPORT_REVISION } from './report-revision.js';

type Values = Readonly<Record<string, string | boolean | undefined>>;
interface Contract {
  options: readonly string[];
  minimum: number;
  maximum: number;
  required?: readonly string[];
}
const dates = ['from', 'to', 'days'];
const selection = ['provider', 'resource', 'group'];
const installation = ['config', 'db'];
const operator = [...installation, 'remote-d1'];
const reports = [...operator, ...dates, 'json'];
const contracts: Readonly<Record<string, Contract>> = {
  impact: { options: [...installation, ...dates, 'peer', 'demo'], minimum: 1, maximum: 1 },
  campaign: { options: [...installation, 'input', 'forget', 'apply'], minimum: 1, maximum: 1 },
  monitor: {
    options: [
      ...installation,
      'archive',
      'input',
      'fetch',
      'apply',
      'sync',
      'interval-hours',
      'quota-root',
    ],
    minimum: 0,
    maximum: 0,
    required: ['archive'],
  },
  content: {
    options: ['db', 'demo', 'days', 'input', 'platform', 'columns', 'json'],
    minimum: 0,
    maximum: 3,
  },
  init: {
    options: [
      'config',
      'project',
      'package',
      'repository',
      'npm-versions',
      'helm-chart',
      'dockerhub',
      'artifacthub',
      'pypi',
      'gsc',
      'google-ai',
      'bing',
      'bing-timezone',
      'bing-crawl',
    ],
    minimum: 0,
    maximum: 0,
  },
  validate: { options: ['config', 'json'], minimum: 0, maximum: 0 },
  coverage: { options: ['config', 'input', 'json'], minimum: 0, maximum: 0, required: ['input'] },
  'coverage-report': {
    options: [...operator, 'input', 'json'],
    minimum: 0,
    maximum: 0,
    required: ['input'],
  },
  connectors: { options: ['json'], minimum: 0, maximum: 0 },
  integrations: { options: ['json'], minimum: 0, maximum: 0 },
  graph: { options: ['config', 'json'], minimum: 1, maximum: 1 },
  plan: {
    options: ['config', ...selection, ...dates, 'chunk-days', 'max-jobs', 'json'],
    minimum: 0,
    maximum: 0,
  },
  sync: {
    options: [
      ...operator,
      ...selection,
      ...dates,
      'max-jobs',
      'rotate',
      'due-only',
      'ready-only',
      'execution-profile',
      'dry-run',
      'json',
    ],
    minimum: 0,
    maximum: 0,
  },
  reconcile: {
    options: [...installation, ...selection, 'ready-only', 'execution-profile', 'json'],
    minimum: 0,
    maximum: 0,
  },
  backfill: {
    options: [...installation, ...selection, ...dates, 'chunk-days', 'max-jobs', 'dry-run', 'json'],
    minimum: 0,
    maximum: 0,
    required: ['from', 'to'],
  },
  probe: {
    options: ['config', ...selection, 'from', 'to', 'max-jobs', 'json'],
    minimum: 0,
    maximum: 0,
  },
  inspect: {
    options: [...operator, 'resource', 'input', 'out', 'json'],
    minimum: 0,
    maximum: 0,
    required: ['resource', 'input'],
  },
  doctor: { options: [...operator, 'json'], minimum: 0, maximum: 0 },
  mcp: { options: [...installation, 'demo'], minimum: 0, maximum: 0 },
  'mcp-config': { options: [...installation, 'demo'], minimum: 0, maximum: 0 },
  digest: {
    options: [...installation, 'demo', 'archive', 'compact', 'json'],
    minimum: 1,
    maximum: 1,
  },
  channels: {
    options: [...installation, 'demo', 'days', 'to', 'compare', 'json'],
    minimum: 1,
    maximum: 1,
  },
  'mentions-watch': {
    options: [...installation, 'input', 'fetch', 'apply', 'quota-root', 'changes'],
    minimum: 0,
    maximum: 0,
    required: ['input'],
  },
  mentions: {
    options: [
      ...installation,
      'resource',
      'input',
      'source',
      'tag',
      'account',
      'fetch',
      'apply',
      'forget',
      'observed-on',
      'quota-root',
      'only',
      'json',
    ],
    minimum: 1,
    maximum: 1,
  },
  'release-review': {
    options: [...installation, 'demo', 'date', 'days', 'metric', 'resource', 'json'],
    minimum: 0,
    maximum: 1,
  },
  'review-record': {
    options: [...operator, 'input', 'expected-revision', 'json'],
    minimum: 0,
    maximum: 0,
    required: ['input'],
  },
  'review-history': {
    options: [...operator, 'limit', 'review-id', 'json'],
    minimum: 1,
    maximum: 1,
  },
  report: { options: [...reports, 'format', 'out'], minimum: 1, maximum: 1 },
  brief: { options: [...reports, 'format', 'out'], minimum: 0, maximum: 1 },
  review: { options: [...reports, 'format', 'out'], minimum: 0, maximum: 0 },
  compare: { options: reports, minimum: 2, maximum: 100 },
  portfolio: { options: reports, minimum: 0, maximum: 0 },
  export: { options: [...installation, 'out'], minimum: 0, maximum: 0, required: ['out'] },
  import: { options: ['db', 'input'], minimum: 0, maximum: 0, required: ['input'] },
  'collect-batch': {
    options: ['root', 'input', 'apply'],
    minimum: 0,
    maximum: 0,
    required: ['root', 'input'],
  },
  'digest-batch': {
    options: ['root', 'input', 'apply', 'compact'],
    minimum: 1,
    maximum: 1,
    required: ['root', 'input'],
  },
  'history-next': {
    options: [...installation, 'apply', 'execution-profile'],
    minimum: 0,
    maximum: 0,
  },
  'history-template': {
    options: ['config', 'resource', 'group', 'out', 'format', 'from', 'to'],
    minimum: 0,
    maximum: 0,
    required: ['resource'],
  },
  'import-history': {
    options: [
      ...installation,
      'input',
      'resource',
      'apply',
      'json',
      'input-format',
      'fail-on-conflict',
    ],
    minimum: 0,
    maximum: 0,
    required: ['input', 'resource'],
  },
  annotate: {
    options: [...operator, 'resource', 'title', 'date'],
    minimum: 0,
    maximum: 0,
    required: ['resource', 'title'],
  },
  compact: { options: installation, minimum: 0, maximum: 0 },
  'compact-batch': {
    options: ['root', 'input', 'max-mib', 'apply'],
    minimum: 0,
    maximum: 0,
    required: ['root', 'input'],
  },
  serve: { options: [...installation, 'port', 'host', 'public-origin'], minimum: 0, maximum: 0 },
  'pilot-rotate': { options: ['root', 'apply'], minimum: 1, maximum: 1, required: ['root'] },
  'pilot-init': {
    options: ['root', 'config', 'apply'],
    minimum: 1,
    maximum: 1,
    required: ['root', 'config'],
  },
  'serve-pilot': {
    options: ['root', 'input', 'port', 'check'],
    minimum: 0,
    maximum: 0,
    required: ['root', 'input'],
  },
  demo: {
    options: ['db', 'serve', 'scenario', 'port', 'host', 'public-origin'],
    minimum: 0,
    maximum: 0,
  },
  visibility: {
    options: ['suite', 'input', 'session', 'out', 'json'],
    minimum: 1,
    maximum: 1,
    required: ['suite'],
  },
};

function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + Number(a[i - 1] !== b[j - 1]),
      );
    row = next;
  }
  return row[b.length]!;
}
/** Never repeats the input. It could be a pasted secret. */
export function unknownCommand(command: string) {
  const [best] = Object.keys(contracts)
    .map((name) => ({ name, away: distance(command.slice(0, 40), name) }))
    .sort((a, b) => a.away - b.away || a.name.localeCompare(b.name));
  return new RiscontroError(
    'CONFIG',
    best && best.away <= 2
      ? 'Unknown command. Did you mean riscontro ' + best.name + '?'
      : 'Unknown command. Run riscontro --help.',
  );
}
export const commandOptions = (command: string) =>
  Object.hasOwn(contracts, command) ? contracts[command]!.options : undefined;

/** Refuse inputs that would otherwise be silently ignored, before opening private state. */
export function validateCliInput(
  command: string,
  args: readonly string[],
  values: Values,
  optionNames: readonly string[],
): void {
  const contract = Object.hasOwn(contracts, command) ? contracts[command]! : undefined;
  if (!contract) throw unknownCommand(command);
  if (args.length < contract.minimum || args.length > contract.maximum)
    throw new RiscontroError(
      'CONFIG',
      'Wrong number of command arguments. Run riscontro ' + command + ' --help.',
    );
  if (new Set(optionNames).size !== optionNames.length)
    throw new RiscontroError('CONFIG', 'Each option may be supplied only once.');
  const unsupported = Object.keys(values).find((key) => !contract.options.includes(key));
  if (unsupported === 'out' || unsupported === 'format') {
    const commands = Object.keys(contracts).filter((name) =>
      contracts[name]!.options.includes(unsupported),
    );
    throw new RiscontroError('CONFIG', `--${unsupported} applies to ${commands.join(', ')}.`);
  }
  if (unsupported)
    throw new RiscontroError(
      'CONFIG',
      `An option does not apply to ${command}. Supported options: ${contract.options.map((key) => '--' + key).join(', ')}.`,
    );
  if (Object.values(values).some((value) => typeof value === 'string' && value.length === 0))
    throw new RiscontroError('CONFIG', 'Option values must not be empty.');
  if (values.demo && (values.db !== undefined || values.config !== undefined))
    throw new RiscontroError('CONFIG', 'The in-memory demo cannot use --db or --config.');
  if (command === 'digest' || command === 'digest-batch') {
    if (!['weekly', 'monthly'].includes(args[0]!))
      throw new RiscontroError('CONFIG', 'Choose digest weekly or digest monthly.');
    if (values.compact && values.json)
      throw new RiscontroError(
        'CONFIG',
        'Use --compact for concise Markdown or --json for the full review.',
      );
    if (values.archive && values.json)
      throw new RiscontroError(
        'CONFIG',
        'Use --archive for private Markdown or --json for standard output.',
      );
  }
  if (command === 'release-review') {
    if (!values.demo && (!args.length || !values.date))
      throw new RiscontroError(
        'CONFIG',
        'Pass a project and --date YYYY-MM-DD or use release-review --demo.',
      );
    if (Number(values.days) > 90)
      throw new RiscontroError('CONFIG', 'Release windows must be between 1 and 90 days per side.');
    if (values.metric && !/^[a-z][a-z0-9_.]{0,127}$/.test(String(values.metric)))
      throw new RiscontroError('CONFIG', 'Invalid metric identifier.');
  }
  for (const name of contract.required ?? [])
    if (typeof values[name] !== 'string' || values[name] === '')
      throw new RiscontroError('CONFIG', `This command requires --${name}.`);
  if (
    values['expected-revision'] !== undefined &&
    (typeof values['expected-revision'] !== 'string' ||
      !REPORT_REVISION.test(values['expected-revision']))
  )
    throw new RiscontroError(
      'CONFIG',
      'Expected revision must be a lowercase SHA-256 current-evidence revision.',
    );
  for (const name of ['days', 'max-jobs', 'chunk-days', 'port', 'limit', 'max-mib']) {
    const value = values[name];
    if (
      value !== undefined &&
      (typeof value !== 'string' ||
        !/^\d+$/.test(value) ||
        !Number.isSafeInteger(Number(value)) ||
        Number(value) < 1)
    )
      throw new RiscontroError('CONFIG', 'Numeric options require positive decimal integers.');
  }
  // A content library is one small file, so it can be compared as a whole.
  const most = command === 'content' ? 3650 : 366;
  if (values.days !== undefined && (Number(values.days) > most || values.from !== undefined))
    throw new RiscontroError(
      'CONFIG',
      '--days must be between 1 and ' + most + ' and cannot combine with --from.',
    );
  if (command === 'serve-pilot' && (Number(values.port) > 65535 || (values.check && values.port)))
    throw new RiscontroError('CONFIG', 'Use --check alone or a port between 1 and 65535.');
  if (
    [
      'report',
      'brief',
      'compare',
      'graph',
      'review-history',
      'release-review',
      'channels',
      'impact',
      'campaign',
      'mentions',
    ].includes(command) &&
    args.some((id) => !/^[a-z][a-z0-9_-]{0,63}$/.test(id))
  )
    throw new RiscontroError('CONFIG', 'Pass valid project identifiers.');
  if (
    command === 'demo' &&
    !values.serve &&
    ['port', 'host', 'public-origin'].some((key) => values[key] !== undefined)
  )
    throw new RiscontroError('CONFIG', 'Demo server options require --serve.');
  if (command === 'visibility') {
    const action = args[0];
    if (!['template', 'report', 'promptfoo'].includes(action ?? ''))
      throw new RiscontroError('CONFIG', 'Choose visibility template, report or promptfoo.');
    const needed = action === 'template' ? 'session' : action === 'report' ? 'input' : undefined;
    if (needed && (typeof values[needed] !== 'string' || !values[needed]))
      throw new RiscontroError('CONFIG', `This visibility action requires --${needed}.`);
    if (['input', 'session'].some((key) => values[key] !== undefined && key !== needed))
      throw new RiscontroError(
        'CONFIG',
        'An input option does not apply to this visibility action.',
      );
  }
}
