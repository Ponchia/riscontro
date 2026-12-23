#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { commandOptions, unknownCommand, validateCliInput } from './cli-options.js';
import { contentCli } from './content/cli.js';
import { localConfig, localDatabase } from './local-paths.js';
import { dashboardToken } from './auth.js';
import { readFileSync, realpathSync } from 'node:fs';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { parseConfig, type Config, type Provider } from './config.js';
import { connectorCatalog, hasConnector } from './collectors/registry.js';
import { RiscontroError, safeError } from './errors.js';
import { Store } from './storage/store.js';
import { SqliteDriver } from './storage/sqlite.js';
import { d1OperatorDriver } from './storage/d1-http.js';
import { recordReview, readReviewHistory, readReviewRecord, reviewSummary } from './journal.js';
import { validateReviewInput } from './review-record.js';
import { sync, doctor, probe, MAX_PROBE_DAYS } from './sync.js';
import { collectReconciliation } from './reconcile.js';
import { projectReport, portfolio, markdownReport } from './report.js';
import { channelReview, formatChannels } from './channels.js';
import { mentions, formatMentions } from './mentions.js';
import { watchMentions } from './mentions-watch.js';
import { impact } from './impact.js';
import { saveCampaign } from './campaign.js';
import { monitor } from './monitor.js';
import { demoReleaseDate, seedDemo, type DemoScenario } from './demo.js';
import { McpReadError, releaseReview } from './mcp/domain.js';
import { startServer } from './server.js';
import { prepareInstallation, rotateDashboardKey } from './installation.js';
import { checkPilot, startPilotServer } from './pilot-server.js';
import { dateInZone, day, reportRange, range } from './time.js';
import { planCollection, markdownPlan } from './plan.js';
import { projectBrief, markdownBrief } from './brief.js';
import { readOwnerReview, markdownReview, reviewPeriods } from './review.js';
import { archiveDigest } from './digest-archive.js';
import { batchDigests } from './digest-batch.js';
import { collectBatch } from './collect-batch.js';
import { compactBatch } from './compact-batch.js';
import { importHistory, archiveTemplate } from './import-history.js';
import { archiveBytes } from './history-csv.js';
import { collectHistory } from './history.js';
import { csvReport } from './report-export.js';
import { visibilityCli } from './visibility-cli.js';
import { privateJson, privateText } from './private-input.js';
import { inspectUrls } from './inspection.js';
import { auditCoverage } from './coverage.js';
import { observedCoverage } from './coverage-report.js';
import { projectGraph } from './project-graph.js';
import { nodeSelfHosted } from './selfhost/node-transport.js';

// The package manifest is the one version source for a checkout and the published archive.
const VERSION: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;
const HELP = `Riscontro ${VERSION} — private project analytics, not a visitor tracker

riscontro init                           Create a validated example configuration
riscontro init --project ID --package NAME [--repository OWNER/REPO]
riscontro init --project ID             Add any combination of the following sources
  --repository OWNER/REPO [--helm-chart NAME]    GitHub counters and release assets
  --package NAME [--npm-versions]               npm daily counts and optional weekly version data
  --artifacthub PACKAGE_UUID --dockerhub OWNER/REPO --pypi NORMALIZED_NAME
  --gsc PROPERTY [--google-ai] --bing URL --bing-timezone ZONE [--bing-crawl]
riscontro content [--days 90] [--demo] [--json]  See which of your posts did better than usual
riscontro content add LINK               Follow a public account by its profile link
riscontro content add PLATFORM ACCOUNT   Or name it: youtube, bluesky, mastodon, substack, medium,
                                         devto, podcast, hackernews, stackoverflow, vimeo,
                                         speakerdeck, wordpress, ghost, tumblr, dailymotion,
                                         peertube, mixcloud, huggingface, lobsters or qiita
riscontro content sync                   Read your followed accounts again
riscontro content import --input FILE    Add an export from LinkedIn, X, YouTube Studio or Meta,
                                         or your own CSV
riscontro content template               Print the CSV columns
riscontro content export > FILE          Save every post with its latest counts as CSV
riscontro content remove PLATFORM ACCOUNT  Stop following an account and keep its history
riscontro channels PROJECT [--days 28] [--to YYYY-MM-DD] [--compare] [--json]
                                         Review sources and compare completed periods
riscontro impact PROJECT [--peer ID] [--days N] [--demo]  Timeline, alerts and campaign results
riscontro campaign PROJECT (--input FILE | --forget ID) [--apply]
riscontro monitor --archive DIR [--input FILE] [--apply [--fetch] [--sync] [--interval-hours N]]
                                         Watch discussions, archive alerts and weekly reports
riscontro mentions PROJECT [--json]      List tracked public discussions in local SQLite
riscontro mentions PROJECT --resource ID --source bluesky|mastodon|hacker-news|devto|stack-overflow
  [--tag TAG | --account DID] (--input FILE | --fetch) [--quota-root DIR] [--only ID] [--apply] [--json]
                                         Preview public post matches or save them to the timeline
riscontro mentions PROJECT --resource ID --source reviewed --input FILE
  [--observed-on YYYY-MM-DD] [--only ID] [--apply] [--json]
                                         Import public LinkedIn, Reddit, X and YouTube links offline
riscontro mentions PROJECT --resource ID --source linkedin --input FILE
  [--account urn:li:organization:ID | --tag TAG | --observed-on YYYY-MM-DD]
  [--only ID] [--apply] [--json]
                                         Import reviewed links or a saved Posts API response
riscontro mentions PROJECT --forget ID [--apply]  Preview or remove one tracked post
riscontro mentions-watch --input FILE [--fetch [--quota-root DIR] [--apply] [--changes]]
                                         Plan public searches or refresh a saved watchlist
                                         --changes includes private IDs and links for follow-up
riscontro validate                       Validate project mappings and credential references
riscontro coverage --input FILE         Offline GitHub/npm and website-source coverage; no DB or API access
riscontro coverage-report --input FILE  Read intended coverage, publications and source lag from existing storage
riscontro connectors                     Offline built-in source capabilities; no credentials needed
riscontro integrations                   Which services were tested with a real account
riscontro graph PROJECT                  Explicit resource relationships; no DB, credentials or network
riscontro plan [--from DATE --to DATE]   Offline, bounded collection plan; no DB or API access
riscontro sync [--provider github]       Collect bounded source windows; --due-only for due jobs
riscontro collect-batch --root DIR --input FILE [--apply]
                                         Preview or run due public jobs within shared daily quotas
riscontro reconcile                    Revisit one opted-in GSC dataset/day; local SQLite only
riscontro backfill --from DATE --to DATE Collect planned chunks with an explicit job budget
riscontro history-next [--apply]         Preview or collect one older chunk from an opted-in dataset
riscontro history-template --resource ID [--group views|clones] [--format json|csv] [--out FILE]
                                         Add --from DATE --to DATE to prefill CSV dates
riscontro import-history --resource ID --input FILE [--input-format json|csv] [--fail-on-conflict] [--apply] [--json]
                                         Preview daily downloads, GitHub or website aggregates. Apply fills gaps.
riscontro probe [--from DATE --to DATE]  Read-only capability check; explicit windows up to 7 days
riscontro inspect --resource ID --input FILE  Inspect an explicit JSON list of 1–20 GSC URLs
riscontro visibility template|report|promptfoo  Offline benchmark; --suite FILE, --session FILE or --input FILE
riscontro doctor                         Check coverage, freshness and credential availability
riscontro report PROJECT [--days 30]      Source-aware report; --format json|markdown|csv
riscontro brief [PROJECT]                Evidence-based summary; omitting ID covers portfolio
riscontro review [--days 30]              Read-only portfolio agenda and next checks
riscontro digest weekly|monthly [--db FILE | --demo] [--compact] [--archive DIR | --json]
                                         Review the last full week or month without collecting
                                         --compact prints one check per project in Markdown
riscontro digest-batch weekly|monthly --root DIR --input FILE [--compact] [--apply]
                                         Preview or archive reviews for up to 100 installations
riscontro release-review --demo          Compare two synthetic weeks in memory
riscontro release-review PROJECT --date YYYY-MM-DD [--days 7] [--metric github.views] [--json]
                                         Compare 1–90 complete days either side, excluding release day
riscontro review-record --input FILE    Save an explicit conclusion with a frozen evidence snapshot
riscontro review-history PROJECT        Read past conclusions; --review-id ID retrieves frozen evidence
riscontro mcp --demo                    Try read-only MCP with synthetic data in memory
riscontro mcp --db FILE                 Serve an existing Riscontro database over stdio
riscontro mcp-config --demo | --db FILE Print a local MCP client configuration without installing it
riscontro compare PROJECT...             Side-by-side reports, never a universal adoption score
riscontro export --out private.json      Portable private snapshot; refuses active collectors
riscontro import --input private.json    Restore into an EMPTY database, transactionally
riscontro annotate --resource ID --title TEXT [--date YYYY-MM-DD]
riscontro compact                        Remove old, unreachable staging rows only
riscontro compact-batch --root DIR --input FILE [--max-mib N] [--apply]
                                         Measure SQLite usage and preview bounded cleanup
riscontro serve [--port 4177]             Authenticated read-only UI/API (loopback default)
riscontro pilot-init ID --root DIR --config FILE [--apply]
                                         Preview or prepare one private installation
riscontro pilot-rotate ID --root DIR [--apply]
                                         Preview or replace one key, then reload the pilot
riscontro serve-pilot --root DIR --input FILE [--check | --port 4177]
                                         Check or serve private dashboards behind a TLS proxy
riscontro demo [--serve --scenario evidence]  Seed isolated SYNTHETIC portfolio or cross-source evidence data

Options: --config FILE (riscontro.config.json), --db FILE (.riscontro/riscontro.db),
 --from YYYY-MM-DD --to YYYY-MM-DD, --resource ID, --group GROUP,
 --max-jobs N --chunk-days N --rotate --dry-run, --json, --format FORMAT,
 Sync/reconcile: --ready-only and --execution-profile free for bounded provider requests.
 --out FILE (exclusive private output), --input FILE, --port N.
 Review record: --expected-revision SHA256 guards the current evidence cited by MCP.
 Operator commands may use --remote-d1 with account/database/token environment settings;
 this reads the hosted configuration and cannot combine with --config or --db.
 Serve only: --host 127.0.0.1|0.0.0.0 and --public-origin https://HOST for a trusted TLS reverse proxy.
Credentials are read from environment variables named by connections.
No command creates a visitor tracker or publishes your collected data.
`;
const OVERVIEW = `Riscontro ${VERSION} — see what worked, privately

Start
  riscontro demo --serve                 Open a dashboard with sample data
  riscontro init --project ID --package NAME --repository OWNER/REPO
  riscontro sync                         Collect your sources
  riscontro brief                        The numbers, what changed and what to check

Content you share
  riscontro content --demo               Sample report
  riscontro content add PLATFORM ACCOUNT YouTube, Bluesky, Mastodon, Substack, podcasts and more
  riscontro content import --input FILE  A LinkedIn, X, YouTube or Meta export, or your CSV
  riscontro content                      Which posts did better than usual

Projects and websites
  riscontro report PROJECT               Every metric, with CSV and JSON output
  riscontro review                       What needs attention across projects
  riscontro serve                        Private local dashboard
  riscontro doctor                       Check coverage and credentials

riscontro help COMMAND shows one command. riscontro help all lists every command.
No command creates a visitor tracker or publishes your data.
`;
/** One command's entries from the full reference, so the two cannot disagree. */
function commandHelp(command: string) {
  const options = commandOptions(command);
  if (!options) throw unknownCommand(command);
  const kept: string[] = [];
  let inside = false;
  for (const line of HELP.split('\n\n').slice(1, -1).join('\n').split('\n')) {
    if (line.startsWith('riscontro '))
      inside = line === 'riscontro ' + command || line.startsWith('riscontro ' + command + ' ');
    if (inside) kept.push(line);
  }
  return [
    ...(kept.length ? kept : ['riscontro ' + command]),
    '',
    'Options: ' + options.map((name) => '--' + name).join(' '),
  ].join('\n');
}
const numeric = (v: string | undefined, fallback: number) => {
  const n = v === undefined ? fallback : Number(v);
  if (!Number.isSafeInteger(n) || n < 1)
    throw new RiscontroError('CONFIG', 'Numeric option must be a positive integer.');
  return n;
};
async function configFrom(path: string): Promise<Config> {
  try {
    return parseConfig(JSON.parse(await readFile(path, 'utf8')));
  } catch (error) {
    if (error instanceof RiscontroError) throw error;
    throw new RiscontroError(
      'CONFIG',
      'Cannot read configuration. Run riscontro init or pass --config.',
    );
  }
}
export async function main(argv = process.argv.slice(2)): Promise<number> {
  const {
    values: v,
    positionals,
    tokens,
  } = parseArgs({
    args: argv,
    allowPositionals: true,
    tokens: true,
    options: {
      config: { type: 'string' },
      project: { type: 'string' },
      package: { type: 'string' },
      repository: { type: 'string' },
      'npm-versions': { type: 'boolean' },
      'helm-chart': { type: 'string' },
      dockerhub: { type: 'string' },
      artifacthub: { type: 'string' },
      pypi: { type: 'string' },
      gsc: { type: 'string' },
      'google-ai': { type: 'boolean' },
      bing: { type: 'string' },
      'bing-timezone': { type: 'string' },
      'bing-crawl': { type: 'boolean' },
      db: { type: 'string' },
      archive: { type: 'string' },
      peer: { type: 'string' },
      sync: { type: 'boolean' },
      'interval-hours': { type: 'string' },
      root: { type: 'string' },
      apply: { type: 'boolean' },
      check: { type: 'boolean' },
      compact: { type: 'boolean' },
      demo: { type: 'boolean' },
      compare: { type: 'boolean' },
      'remote-d1': { type: 'boolean' },
      'review-id': { type: 'string' },
      'expected-revision': { type: 'string' },
      limit: { type: 'string' },
      json: { type: 'boolean' },
      provider: { type: 'string' },
      resource: { type: 'string' },
      source: { type: 'string' },
      account: { type: 'string' },
      tag: { type: 'string' },
      fetch: { type: 'boolean' },
      changes: { type: 'boolean' },
      'observed-on': { type: 'string' },
      forget: { type: 'string' },
      'quota-root': { type: 'string' },
      only: { type: 'string' },
      group: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      days: { type: 'string' },
      'max-jobs': { type: 'string' },
      'max-mib': { type: 'string' },
      rotate: { type: 'boolean' },
      'due-only': { type: 'boolean' },
      'ready-only': { type: 'boolean' },
      'execution-profile': { type: 'string' },
      'dry-run': { type: 'boolean' },
      'chunk-days': { type: 'string' },
      format: { type: 'string' },
      out: { type: 'string' },
      input: { type: 'string' },
      platform: { type: 'string' },
      columns: { type: 'string' },
      'input-format': { type: 'string' },
      'fail-on-conflict': { type: 'boolean' },
      suite: { type: 'string' },
      session: { type: 'string' },
      port: { type: 'string' },
      host: { type: 'string' },
      'public-origin': { type: 'string' },
      title: { type: 'string' },
      date: { type: 'string' },
      metric: { type: 'string' },
      serve: { type: 'boolean' },
      scenario: { type: 'string' },
      help: { type: 'boolean' },
      version: { type: 'boolean' },
    },
  });
  const command = positionals[0] ?? 'help';
  if (v.version) {
    console.log(VERSION);
    return 0;
  }
  if (v.help || command === 'help') {
    const topic = command === 'help' ? positionals[1] : command;
    console.log(topic === 'all' ? HELP : topic ? commandHelp(topic) : OVERVIEW);
    return 0;
  }
  if (v.format && !['json', 'markdown', 'csv'].includes(v.format))
    throw new RiscontroError('CONFIG', 'Output format must be json, markdown or csv.');
  if (v.json && v.format && v.format !== 'json')
    throw new RiscontroError('CONFIG', '--json conflicts with the selected output format.');
  if (
    v['input-format'] !== undefined &&
    v['input-format'] !== 'csv' &&
    v['input-format'] !== 'json'
  )
    throw new RiscontroError('CONFIG', 'Use --input-format csv or json.');
  if (['brief', 'review'].includes(command) && v.format === 'csv')
    throw new RiscontroError(
      'CONFIG',
      'Brief and review support json or markdown. Use report --format csv for metric rows.',
    );
  if (v.scenario && command !== 'demo')
    throw new RiscontroError('CONFIG', '--scenario applies only to the synthetic demo.');
  if (command === 'demo' && v.scenario && !['portfolio', 'evidence'].includes(v.scenario))
    throw new RiscontroError('CONFIG', 'Unknown demo scenario; use portfolio or evidence.');
  if (v['due-only'] && (command !== 'sync' || v.rotate || v.from || v.to || v.days || v['dry-run']))
    throw new RiscontroError(
      'CONFIG',
      'Due-only selection requires sync without rotation, explicit dates or offline dry-run.',
    );
  if (v['dry-run'] && (v['ready-only'] || v['execution-profile'] !== undefined))
    throw new RiscontroError(
      'CONFIG',
      'Offline dry-run cannot apply credential readiness or execution profiles.',
    );
  if (v['dry-run'] && !['sync', 'backfill'].includes(command))
    throw new RiscontroError(
      'CONFIG',
      '--dry-run applies to sync or backfill; plan is always read-only.',
    );
  if (v['chunk-days'] && !['plan', 'backfill'].includes(command))
    throw new RiscontroError('CONFIG', '--chunk-days applies only to plan or backfill.');
  if (command === 'probe') {
    if (v.days !== undefined || v.rotate)
      throw new RiscontroError(
        'CONFIG',
        'Probe uses a source-local day or explicit --from and --to; --days and --rotate do not apply.',
      );
    if ((v.from === undefined) !== (v.to === undefined))
      throw new RiscontroError('CONFIG', 'A dated probe requires both --from and --to.');
  }
  validateCliInput(
    command,
    positionals.slice(1),
    v,
    tokens.flatMap((token) => (token.kind === 'option' ? [token.name] : [])),
  );
  if (v['execution-profile'] !== undefined && v['execution-profile'] !== 'free')
    throw new RiscontroError('CONFIG', 'Invalid execution profile; supported value is free.');
  if (
    v['execution-profile'] === 'free' &&
    v['max-jobs'] !== undefined &&
    Number(v['max-jobs']) !== 1
  )
    throw new RiscontroError('CONFIG', 'The Free execution profile requires exactly one job.');
  const collectionBounds =
    v['remote-d1'] || v['execution-profile'] === 'free'
      ? { maximumRequests: 8, maximumBytes: 262144, maximumRows: 250, retryRateLimits: false }
      : {};
  const probeWindow =
    command === 'probe' && v.from !== undefined && v.to !== undefined
      ? range(v.from, v.to, MAX_PROBE_DAYS)
      : undefined;
  const now = new Date();
  const configFile = () => (v.config === undefined ? localConfig() : resolve(v.config));
  if (command === 'history-template') {
    const output = archiveTemplate(await configFrom(configFile()), v.resource!, v.group, now, v);
    if (v.out)
      await writeFile(v.out, output + (v.format === 'csv' ? '\r\n' : '\n'), {
        flag: 'wx',
        mode: 0o600,
      });
    else console.log(output);
    return 0;
  }
  // Installation-owned capability for self-hosted analytics instances (ADR
  // 0004). Only this Node entry point creates it; no flag or config selects it.
  const bindings = { selfHosted: nodeSelfHosted(process.env) };
  const selection = {
    provider: v.provider as Provider | undefined,
    resourceId: v.resource,
    group: v.group,
  };
  const planOptions = {
    ...selection,
    now,
    window:
      v.from || v.to
        ? reportRange({ from: v.from, to: v.to, days: numeric(v.days, 14) }, now)
        : undefined,
    chunkDays: v['chunk-days'] ? numeric(v['chunk-days'], 7) : undefined,
    maxJobs: v['max-jobs'] ? numeric(v['max-jobs'], 64) : undefined,
  };
  const plannedOptions = (config: Config) => ({
    ...planOptions,
    window:
      v.from || v.to || v.days
        ? reportRange(
            { from: v.from, to: v.to, days: numeric(v.days, config.settings.lookbackDays) },
            now,
          )
        : undefined,
  });
  if (command === 'visibility') return visibilityCli(positionals[1], v);
  if (command === 'integrations') {
    const { integrations, testLabel } = await import('./integrations.js');
    const rows = integrations();
    if (v.json) {
      console.log(JSON.stringify({ schemaVersion: 1, integrations: rows }, null, 2));
      return 0;
    }
    let group = '';
    for (const row of rows) {
      if (row.group !== group) console.log((group ? '\n' : '') + (group = row.group));
      console.log(
        ('  ' + row.name.padEnd(32) + testLabel[row.level].padEnd(16) + (row.note ?? '')).trimEnd(),
      );
    }
    return 0;
  }
  if (command === 'connectors') {
    if (
      positionals.length !== 1 ||
      v.config ||
      v.db ||
      v.input ||
      v.provider ||
      v.resource ||
      v.group
    )
      throw new RiscontroError(
        'CONFIG',
        'Connector discovery accepts no installation or source selection.',
      );
    console.log(JSON.stringify({ schemaVersion: 1, connectors: connectorCatalog() }, null, 2));
    return 0;
  }
  if (v['remote-d1'] && (v.config !== undefined || v.db !== undefined))
    throw new RiscontroError(
      'CONFIG',
      'Remote D1 reads its authoritative configuration; omit --config and --db.',
    );
  if (
    v['remote-d1'] &&
    command === 'sync' &&
    (!v.resource ||
      !v.group ||
      !v.from ||
      v.to !== v.from ||
      v.rotate ||
      v['due-only'] ||
      (v['max-jobs'] !== undefined && v['max-jobs'] !== '1'))
  )
    throw new RiscontroError(
      'CONFIG',
      'Remote sync requires one explicit resource, group and source day (--from equals --to), with one job.',
    );
  if (v.limit !== undefined && Number(v.limit) > 100)
    throw new RiscontroError('CONFIG', 'Review history limit must be between 1 and 100.');
  if (command === 'pilot-rotate') {
    console.log(JSON.stringify(await rotateDashboardKey(v.root!, positionals[1]!, !!v.apply)));
    return 0;
  }
  if (command === 'pilot-init') {
    const config = parseConfig(await privateJson(configFile(), 1024 * 1024));
    const result = await prepareInstallation(v.root!, positionals[1]!, config, !!v.apply);
    console.log(JSON.stringify(result));
    return 0;
  }
  if (command === 'serve-pilot') {
    if (v.check) {
      console.log(JSON.stringify(await checkPilot(v.root!, v.input!)));
      return 0;
    }
    const port = numeric(v.port, 4177);
    const { server, installations, reload } = await startPilotServer(v.root!, v.input!, port);
    console.log(
      `Serving ${installations} private dashboards on 127.0.0.1:${port} behind the configured HTTPS proxy.`,
    );
    process.on('SIGHUP', () => {
      void reload().then(
        (count) => console.log(`Loaded ${count} private dashboards.`),
        () =>
          console.error(
            'Pilot reload failed. Check the manifest and dashboard keys. Previous routes retained.',
          ),
      );
    });
    const stop = () => server.close(() => process.exit(0));
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    return 0;
  }
  if (command === 'compact-batch') {
    const result = await compactBatch(v.root!, await privateJson(v.input, 128 * 1024), {
      apply: !!v.apply,
      maxMiB: v['max-mib'] ? Number(v['max-mib']) : undefined,
    });
    console.log(JSON.stringify(result, null, 2));
    return result.failed || result.overBudget || result.deferred ? 2 : 0;
  }
  if (command === 'collect-batch') {
    const result = await collectBatch(v.root!, await privateJson(v.input, 128 * 1024), {
      apply: !!v.apply,
    });
    console.log(JSON.stringify(result, null, 2));
    return result.failed ? 2 : 0;
  }
  if (command === 'digest-batch') {
    const result = await batchDigests(v.root!, await privateJson(v.input, 16384), {
      cadence: positionals[1] as 'weekly' | 'monthly',
      apply: !!v.apply,
      compact: !!v.compact,
      now,
    });
    console.log(JSON.stringify(result, null, 2));
    return result.failed ? 2 : 0;
  }
  if (command === 'graph') {
    if (positionals.length !== 2 || Object.keys(v).some((key) => !['config', 'json'].includes(key)))
      throw new RiscontroError(
        'CONFIG',
        'Use riscontro graph PROJECT --config FILE --json; graph reads configuration only.',
      );
    const config = await configFrom(configFile());
    console.log(JSON.stringify(projectGraph(config, positionals[1]!), null, 2));
    return 0;
  }
  if (command === 'coverage') {
    if (!v.input || positionals.length !== 1)
      throw new RiscontroError('CONFIG', 'Use riscontro coverage --input inventory.json.');
    const config = await configFrom(configFile());
    const input = await privateJson(resolve(v.input), 256 * 1024);
    const result = auditCoverage(config, input);
    console.log(JSON.stringify(result, null, 2));
    return result.configured ? 0 : 2;
  }
  if (command === 'probe') {
    const config = await configFrom(configFile());
    const result = await probe(config, process.env, {
      ...selection,
      now,
      maxJobs: planOptions.maxJobs,
      bindings,
      window: probeWindow,
    });
    console.log(JSON.stringify(result, null, 2));
    return result.omittedJobs || result.results.some((x) => x.status === 'unavailable') ? 2 : 0;
  }

  if (command === 'plan' || command === 'validate' || v['dry-run']) {
    const config = await configFrom(configFile());
    if (v.rotate && v['dry-run'])
      throw new RiscontroError(
        'CONFIG',
        'Offline planning does not read the rotation cursor. Omit --rotate to preview date jobs.',
      );
    const result =
      command === 'validate'
        ? { valid: true, projects: config.projects.length, resources: config.resources.length }
        : planCollection(config, {
            ...plannedOptions(config),
            chunkDays: command === 'sync' ? 366 : planOptions.chunkDays,
          });
    console.log(
      v.json
        ? JSON.stringify(result, null, 2)
        : 'jobs' in result
          ? markdownPlan(result)
          : 'Configuration is valid; no database or provider connection was opened.',
    );
    return 0;
  }

  if (command === 'init') {
    const configPath = configFile();
    let example: string;
    if (v['npm-versions'] && !v.package)
      throw new RiscontroError('CONFIG', '--npm-versions requires --package.');
    if (v['helm-chart'] && !v.repository)
      throw new RiscontroError('CONFIG', '--helm-chart requires --repository.');
    if (v['google-ai'] && !v.gsc) throw new RiscontroError('CONFIG', '--google-ai requires --gsc.');
    if (Boolean(v.bing) !== Boolean(v['bing-timezone']) || (v['bing-crawl'] && !v.bing))
      throw new RiscontroError(
        'CONFIG',
        'Use --bing and --bing-timezone together for Bing statistics.',
      );
    const sources = [
      v.package,
      v.repository,
      v.artifacthub,
      v.pypi,
      v.dockerhub,
      v.gsc,
      v.bing,
    ].some(Boolean);
    if (v.project || sources) {
      if (!v.project || !sources)
        throw new RiscontroError(
          'CONFIG',
          'Supply --project ID and at least one source, such as --package NAME or --repository OWNER/REPO.',
        );
      const resources = [
        ...(v.package
          ? [
              {
                id: 'package',
                provider: 'npm',
                package: v.package,
                collectVersions: v['npm-versions'],
              },
            ]
          : []),
        ...(v.repository
          ? [
              {
                id: 'repository',
                provider: 'github',
                repository: v.repository,
                helmChart: v['helm-chart'],
                groups: ['repository', 'releases'],
              },
            ]
          : []),
        ...(v.artifacthub
          ? [{ id: 'artifacthub', provider: 'artifacthub', packageId: v.artifacthub }]
          : []),
        ...(v.pypi ? [{ id: 'pypi', provider: 'pypi', package: v.pypi }] : []),
        ...(v.dockerhub
          ? [{ id: 'dockerhub', provider: 'dockerhub', repository: v.dockerhub }]
          : []),
        ...(v.gsc
          ? [
              {
                id: 'google',
                provider: 'gsc',
                siteUrl: v.gsc,
                connection: 'gsc',
                collectQueries: false,
              },
            ]
          : []),
        ...(v['google-ai']
          ? [
              {
                id: 'google-ai',
                provider: 'gsc',
                siteUrl: v.gsc,
                connection: 'gsc',
                searchScope: 'generativeAi',
                collectQueries: false,
              },
            ]
          : []),
        ...(v.bing
          ? [
              {
                id: 'bing',
                provider: 'bing',
                siteUrl: v.bing,
                timezone: v['bing-timezone'],
                connection: 'bing',
                collectQueries: false,
                collectCrawlStats: v['bing-crawl'],
              },
            ]
          : []),
      ];
      const config = {
        version: 1,
        connections: [
          ...(v.gsc
            ? [{ id: 'gsc', provider: 'gsc', serviceAccountJsonEnv: 'GSC_SERVICE_ACCOUNT_JSON' }]
            : []),
          ...(v.bing
            ? [{ id: 'bing', provider: 'bing', apiKeyEnv: 'BING_WEBMASTER_API_KEY' }]
            : []),
        ],
        resources,
        projects: [
          {
            id: v.project,
            label: v.project,
            resources: resources.map(({ id }) => ({ resource: id })),
          },
        ],
        // Match the default report period, so the first report is not half empty.
        settings: { lookbackDays: 30 },
      };
      parseConfig(config);
      example = JSON.stringify(config, null, 2) + '\n';
    } else
      example = await readFile(
        fileURLToPath(new URL('../examples/quickstart.json', import.meta.url)),
        'utf8',
      );
    try {
      await writeFile(configPath, example, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST')
        throw new RiscontroError(
          'CONFIG',
          'Configuration already exists. Review it or choose a new --config path.',
        );
      throw error;
    }
    console.log(
      [
        `Created ${configPath}. Review projects, sources and credential references before sync.`,
        ...(v.project
          ? [
              'Next: riscontro sync, then riscontro brief ' + v.project,
              ...(v.repository
                ? ['Public GitHub counts need no token. Traffic and private repositories do.']
                : []),
            ]
          : []),
      ].join('\n'),
    );
    return 0;
  }
  if (command === 'content') return contentCli(positionals.slice(1), v, now);
  const isDemo = command === 'demo';
  const scenario: DemoScenario = v.scenario === 'evidence' ? 'evidence' : 'portfolio';
  const dbPath =
    v.db !== undefined
      ? resolve(v.db)
      : v.demo || v['remote-d1']
        ? ':memory:'
        : localDatabase(isDemo ? scenario : undefined);
  if (command === 'monitor')
    return monitor(dbPath, v, now, v.config ? await configFrom(configFile()) : undefined, bindings);
  if (command === 'campaign') {
    const result = await saveCampaign(
      dbPath,
      positionals[1]!,
      v.input ? await privateJson(v.input, 4096) : undefined,
      v.forget,
      Boolean(v.apply),
      v.config ? await configFrom(configFile()) : undefined,
    );
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }
  if (command === 'mentions-watch') {
    const result = await watchMentions(
      dbPath,
      await privateJson(v.input, 64 * 1024),
      v,
      now,
      v.config ? await configFrom(configFile()) : undefined,
    );
    console.log(JSON.stringify(result, null, 2));
    return result.outcomes.some((row) => row.status === 'failed') ? 2 : 0;
  }
  if (command === 'mentions') {
    const result = await mentions(
      dbPath,
      positionals[1]!,
      v,
      now,
      v.config ? await configFrom(configFile()) : undefined,
    );
    console.log(v.json ? JSON.stringify(result, null, 2) : formatMentions(result));
    return 0;
  }
  // Read bounded bytes and parse before creating a restore destination. An invalid
  // private JSON file must not create a database or echo its contents.
  const archive = command === 'import' ? await privateJson(v.input, 100 * 1024 * 1024) : undefined;
  if (command === 'history-next') {
    const config = await configFrom(configFile());
    if (config.demo)
      throw new RiscontroError('CONFIG', 'History collection requires a non-demo installation.');
    await stat(dbPath).catch(() => {
      throw new RiscontroError(
        'CONFIG',
        'Start with a regular sync to initialize the installation.',
      );
    });
    const store = new Store(new SqliteDriver(dbPath, { readOnly: !v.apply }));
    try {
      if (
        (await store.getSetting('schema_version')) !== '1' ||
        JSON.stringify(await store.getConfig()) !== JSON.stringify(config)
      )
        throw new RiscontroError(
          'CONFLICT',
          'Run a regular sync with the reviewed configuration before collecting history.',
        );
      if (!v.apply) {
        const next = await collectHistory(config, store, {}, { now, preview: true });
        console.log(
          JSON.stringify(
            { mode: 'preview', pending: next.pending, job: next.next ?? null },
            null,
            2,
          ),
        );
        return 0;
      }
      const owner = crypto.randomUUID();
      if (!(await store.acquire('history-scheduler', owner)))
        throw new RiscontroError('CONFLICT', 'History scheduler is already running.');
      try {
        const result = await collectHistory(config, store, process.env, {
          now,
          bindings,
          ...collectionBounds,
        });
        console.log(JSON.stringify(result, null, 2));
        return result.results.some((row) => row.status !== 'success') ? 2 : 0;
      } finally {
        await store.release('history-scheduler', owner);
      }
    } finally {
      store.driver.close?.();
    }
  }
  if (command === 'import-history') {
    const config = await configFrom(configFile());
    const result = await importHistory(
      config,
      v.resource!,
      v['input-format'] === 'csv'
        ? await privateText(v.input, archiveBytes)
        : await privateJson(v.input, archiveBytes),
      dbPath,
      !!v.apply,
      now,
      { format: v['input-format'], failOnConflict: v['fail-on-conflict'] },
    );
    console.log(
      v.json
        ? JSON.stringify(result, null, 2)
        : [
            `${result.provider} · ${result.resourceId} · ${result.group} · ${result.window.from} to ${result.window.to} (${result.timezone})`,
            `Days supplied ${result.suppliedDays} · Already published ${result.skippedPublishedDays} · Eligible gaps ${result.newDays}`,
            `Days missing from this file ${result.missingDays}`,
            ...result.firstMissingRanges.map(
              (gap) =>
                '  Missing from file · ' + gap.from + (gap.to === gap.from ? '' : ' to ' + gap.to),
            ),
            `Matching days ${result.matchingDays} · Differing days ${result.differingDays}` +
              (result.firstDifferences.length
                ? ' (starting with ' + result.firstDifferences.join(', ') + ')'
                : ''),
            result.blocked
              ? 'Conflicting dates blocked the entire file. No days published.'
              : v.apply
                ? `Days added ${result.publishedDays}. Previously published days were preserved.`
                : 'Preview only. Review the source and dates before using --apply.',
          ].join('\n'),
    );
    return result.blocked ? 2 : 0;
  }
  let inspectionInput: string[] | undefined;
  if (command === 'inspect') {
    const input = await privateJson(v.input, 65536);
    if (!Array.isArray(input) || input.some((url) => typeof url !== 'string'))
      throw new RiscontroError('CONFIG', 'Inspection input must be a JSON array of URL strings.');
    inspectionInput = input;
  }
  if (command === 'coverage-report') {
    const input = await privateJson(v.input, 256 * 1024);
    const store = new Store(
      v['remote-d1'] ? d1OperatorDriver(process.env) : new SqliteDriver(dbPath, { readOnly: true }),
    );
    try {
      if ((await store.getSetting('schema_version')) !== '1')
        throw new RiscontroError('SCHEMA', 'Coverage requires an existing supported database.');
      const config = await store.getConfig();
      if (!config)
        throw new RiscontroError('CONFIG', 'Coverage requires an existing registered database.');
      if (v.config && JSON.stringify(await configFrom(configFile())) !== JSON.stringify(config))
        throw new RiscontroError(
          'CONFLICT',
          'Coverage configuration differs from the registered database. Reconcile it explicitly before reading evidence.',
        );
      const result = await observedCoverage(config, store, input, now);
      console.log(JSON.stringify(result, null, 2));
      return result.configurationAudit.configured ? 0 : 2;
    } finally {
      store.driver.close?.();
    }
  }
  if (
    command === 'mcp' ||
    command === 'mcp-config' ||
    command === 'digest' ||
    command === 'impact' ||
    command === 'release-review' ||
    command === 'channels'
  ) {
    if (command === 'release-review' && v.date) day(v.date);
    let driver: SqliteDriver;
    try {
      driver = v.demo ? new SqliteDriver(':memory:') : new SqliteDriver(dbPath, { readOnly: true });
    } catch {
      throw new RiscontroError(
        'UNAVAILABLE',
        v.demo
          ? 'Could not start the in-memory demo.'
          : `Cannot open the Riscontro database read-only. Check --db and file permissions. Run riscontro sync separately to collect data, or try riscontro ${command} --demo without an account.`,
      );
    }
    const store = new Store(driver);
    try {
      if (v.demo) {
        await store.migrate();
        await seedDemo(store, now, 'evidence');
        driver.database.exec('PRAGMA query_only=ON');
      }
      if ((await store.getSetting('schema_version')) !== '1')
        throw new RiscontroError(
          'SCHEMA',
          'Read-only access requires an existing supported database.',
        );
      const config = await store.getConfig();
      if (!config)
        throw new RiscontroError(
          'CONFIG',
          'Read-only access requires an existing registered database. Run an explicit setup or collection first.',
        );
      if (v.config && JSON.stringify(await configFrom(configFile())) !== JSON.stringify(config))
        throw new RiscontroError(
          'CONFLICT',
          'Configuration differs from the registered database. Reconcile it explicitly before reading evidence.',
        );
      if (command === 'impact') {
        const window = reportRange({ from: v.from, to: v.to, days: numeric(v.days, 30) }, now);
        console.log(
          JSON.stringify(
            await impact(config, store, positionals[1]!, window, now, v.peer),
            null,
            2,
          ),
        );
        driver.close();
        return 0;
      }
      if (command === 'digest') {
        const cadence = positionals[1] as 'weekly' | 'monthly';
        const period = reviewPeriods(config, now)[cadence];
        const review = await readOwnerReview(config, store, period, now);
        if (v.archive) {
          const result = await archiveDigest(v.archive, cadence, review, v.compact);
          console.log(result.status + ' ' + result.filename);
        } else
          console.log(
            v.json
              ? JSON.stringify({ ...review, cadence }, null, 2)
              : markdownReview(review, v.compact),
          );
        driver.close();
        return 0;
      }
      if (command === 'channels') {
        const result = await channelReview(
          config,
          store,
          positionals[1]!,
          { days: numeric(v.days, 28), to: v.to, compare: v.compare },
          now,
        );
        driver.close();
        console.log(v.json ? JSON.stringify(result, null, 2) : formatChannels(result));
        return 0;
      }
      if (command === 'release-review') {
        const projectId = positionals[1] ?? 'bronto-ui';
        const result = await releaseReview(
          { config, store, now },
          {
            projectId,
            releaseDate: v.date ?? demoReleaseDate(now),
            days: numeric(v.days, 7),
            metric: v.metric,
            resourceId: v.resource,
            limit: Number.MAX_SAFE_INTEGER,
          },
        );
        driver.close();
        if (v.json) console.log(JSON.stringify(result, null, 2));
        else {
          console.log(
            `${result.demo ? 'SYNTHETIC DEMO · ' : ''}${projectId} · release ${result.releaseDate}`,
          );
          console.log(
            `${result.before.from} to ${result.before.to}  →  ${result.after.from} to ${result.after.to}`,
          );
          if (!result.comparisons.total) console.log('No series matched this selection.');
          for (const row of result.comparisons.items) {
            const change = row.absoluteChange;
            const delta = change === null ? row.reason : `${change > 0 ? '+' : ''}${change}`;
            console.log(
              `${row.resourceId} / ${row.metric}  ${row.before.value ?? '—'} → ${row.after.value ?? '—'}  (${delta})`,
            );
          }
          console.log(result.guidance);
        }
        return 0;
      }
      if (command === 'mcp-config') {
        const cli = fileURLToPath(import.meta.url);
        if (!cli.endsWith('.js'))
          throw new RiscontroError(
            'CONFIG',
            'Run the installed riscontro binary or build first and run node dist/cli.js mcp-config.',
          );
        const args = v.demo
          ? ['--demo']
          : ['--db', dbPath, ...(v.config ? ['--config', configFile()] : [])];
        console.log(
          JSON.stringify(
            {
              mcpServers: {
                riscontro: {
                  type: 'stdio',
                  command: process.execPath,
                  args: [cli, 'mcp', ...args],
                },
              },
            },
            null,
            2,
          ),
        );
        driver.close();
        return 0;
      }
      const { startRiscontroMcpStdio } = await import('./mcp/stdio.js');
      await startRiscontroMcpStdio(
        { config, store, ...(v.demo ? { now } : { secrets: process.env, bindings }) },
        {
          version: VERSION,
          onClose: () => store.driver.close?.(),
        },
      );
      return 0;
    } catch (error) {
      store.driver.close?.();
      if (error instanceof McpReadError)
        throw new RiscontroError(
          error.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'CONFIG',
          error.message,
        );
      if (error instanceof RiscontroError) throw error;
      throw new RiscontroError(
        'UNAVAILABLE',
        `Check the Riscontro SQLite database and schema with riscontro doctor, or try riscontro ${command} --demo. No provider data was fetched.`,
      );
    }
  }
  const reviewInput =
    command === 'review-record'
      ? validateReviewInput(await privateJson(v.input, 65536))
      : undefined;
  // Resolve configuration before opening SQLite, including ambiguous upgrade paths.
  const local =
    !isDemo && !v['remote-d1'] && command !== 'import' ? await configFrom(configFile()) : undefined;
  const store = new Store(
    v['remote-d1'] ? d1OperatorDriver(process.env) : new SqliteDriver(dbPath),
  );
  if (v['remote-d1']) {
    if ((await store.getSetting('schema_version')) !== '1')
      throw new RiscontroError(
        'SCHEMA',
        'Remote database requires the supported operator migrations.',
      );
  } else await store.migrate();
  let hold = false;
  try {
    if (command === 'import') {
      await store.import(archive);
      console.log('Import completed atomically into the empty database.');
      return 0;
    }
    let config: Config;
    if (isDemo) {
      config = await seedDemo(store, now, scenario);
      const path = resolve(
        dirname(dbPath) === resolve('.pulse') ? '.pulse' : '.riscontro',
        scenario === 'evidence' ? 'demo-evidence.config.json' : 'demo.config.json',
      );
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
      console.log(`SYNTHETIC demo data seeded in ${dbPath}. No provider requests were made.`);
      if (!v.serve) {
        console.log(`Open it: riscontro serve --config ${path} --db ${dbPath}`);
        return 0;
      }
    } else if (v['remote-d1']) {
      const registered = await store.getConfig();
      if (!registered)
        throw new RiscontroError('CONFIG', 'The remote database has no registered configuration.');
      config = registered;
    } else config = local!;
    if (!v['remote-d1']) await store.register(config);
    if (command === 'review-record') {
      const record = await recordReview(config, store, reviewInput, now, v['expected-revision']);
      console.log(JSON.stringify(reviewSummary(record), null, 2));
      return 0;
    }
    if (command === 'review-history') {
      const projectId = positionals[1]!;
      const result = v['review-id']
        ? await readReviewRecord(config, store, projectId, v['review-id'])
        : {
            schemaVersion: 1,
            projectId,
            reviews: (await readReviewHistory(config, store, projectId, numeric(v.limit, 20))).map(
              reviewSummary,
            ),
          };
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }
    if (command === 'inspect') {
      if (!v.resource)
        throw new RiscontroError('CONFIG', 'Inspection requires --resource ID and --input FILE.');
      const results = await inspectUrls(config, v.resource, inspectionInput!, process.env);
      await store.addInspections(results);
      const output =
        JSON.stringify({ schemaVersion: 1, resourceId: v.resource, results }, null, 2) + '\n';
      if (v.out) await writeFile(v.out, output, { flag: 'wx', mode: 0o600 });
      else console.log(output);
      return results.some((row) => row.status !== 'observed') ? 2 : 0;
    }
    const today = dateInZone(now),
      period = reportRange({ from: v.from, to: v.to, days: numeric(v.days, 30) }, now);
    const emit = async (value: unknown, text: string, format = 'markdown') => {
      const output =
        v.json || v.format === 'json' || format === 'json'
          ? JSON.stringify(value, null, 2) + '\n'
          : text;
      if (v.out) {
        await writeFile(v.out, output, { flag: 'wx', mode: 0o600 });
        console.log('Private report written without overwriting any existing file.');
      } else console.log(output);
    };
    const print = (value: unknown, text?: string) =>
      console.log(v.json || !text ? JSON.stringify(value, null, 2) : text);
    if (command === 'reconcile') {
      const key = 'reconciliation-scheduler';
      const owner = crypto.randomUUID();
      if (!(await store.acquire(key, owner)))
        throw new RiscontroError(
          'CONFLICT',
          'Another collector holds the reconciliation scheduler.',
        );
      try {
        const result = await collectReconciliation(config, store, process.env, {
          ...selection,
          ...collectionBounds,
          readyOnly: v['ready-only'],
          now,
          bindings,
        });
        print(result);
        return result.results.some((row) => row.status === 'failed') ? 2 : 0;
      } finally {
        await store.release(key, owner);
      }
    }
    if (command === 'sync') {
      if (v.provider && !hasConnector(v.provider))
        throw new RiscontroError('CONFIG', 'Unknown provider.');
      const results = await sync(config, store, process.env, {
        provider: v.provider as Provider | undefined,
        resourceId: v.resource,
        group: v.group,
        window: plannedOptions(config).window,
        maxJobs: v['max-jobs']
          ? numeric(v['max-jobs'], 1)
          : v['due-only'] || v['remote-d1'] || v['execution-profile'] === 'free'
            ? 1
            : undefined,
        ...collectionBounds,
        readyOnly: v['ready-only'],
        rotate: v.rotate,
        dueOnly: v['due-only'],
        bindings,
      });
      print(
        results,
        results
          .map(
            (x) =>
              `${x.status.padEnd(7)} ${x.resourceId}/${x.group}: ${x.rows} rows, ${x.requests} requests${x.code ? ' · ' + x.code + ': ' + x.message : ''}`,
          )
          .join('\n'),
      );
      return results.some((x) => x.status === 'failed') ? 2 : 0;
    }
    if (command === 'backfill') {
      if (!v.from || !v.to)
        throw new RiscontroError(
          'CONFIG',
          'Backfill requires both --from and --to. Review riscontro plan first.',
        );
      const plan = planCollection(config, plannedOptions(config));
      if (plan.omittedJobs)
        throw new RiscontroError(
          'ROW_LIMIT',
          'Backfill plan exceeds the job budget. Narrow the selection or explicitly raise --max-jobs; no provider requests were made.',
        );
      if (!plan.jobs.length)
        throw new RiscontroError(
          'UNAVAILABLE',
          'No provider-retrievable dates remain in this plan.',
        );
      const results = [];
      for (const job of plan.jobs)
        results.push(
          ...(await sync(config, store, process.env, {
            resourceId: job.resourceId,
            group: job.group,
            window: job.window,
            now,
            bindings,
          })),
        );
      print({ plan, results });
      return results.some((r) => r.status === 'failed') ? 2 : 0;
    }
    if (command === 'doctor') {
      const result = await doctor(config, store, process.env, undefined, bindings);
      print(
        result,
        result.resources
          .map(
            (x) =>
              `${x.status.padEnd(20)} ${x.resourceId}/${x.group}${x.lastSuccess ? ' last success ' + x.lastSuccess : ''}`,
          )
          .join('\n'),
      );
      return result.healthy ? 0 : 2;
    }
    if (command === 'report') {
      const id = positionals[1];
      if (!id) throw new RiscontroError('CONFIG', 'Pass a project ID.');
      const result = await projectReport(config, store, id, period);
      await emit(result, v.format === 'csv' ? csvReport(result) : markdownReport(result));
      return 0;
    }
    if (command === 'brief') {
      const ids = positionals[1] ? [positionals[1]] : config.projects.map((p) => p.id);
      const briefs = [];
      for (const id of ids) {
        const report = await projectReport(config, store, id, period, now);
        const today = dateInZone(now);
        // Explicit dates are respected as given.
        const latest =
          v.to === undefined && period.to < today
            ? await projectReport(config, store, id, { from: period.from, to: today }, now)
            : undefined;
        briefs.push(projectBrief(report, 20, report.resources, latest));
      }
      await emit(
        positionals[1]
          ? briefs[0]
          : { schemaVersion: 1, demo: config.demo, window: period, briefs },
        briefs.map(markdownBrief).join('\n---\n'),
      );
      return 0;
    }
    if (command === 'review') {
      const result = await readOwnerReview(config, store, period, now);
      await emit(result, markdownReview(result));
      return 0;
    }
    if (command === 'compare') {
      const ids = positionals.slice(1);
      if (ids.length < 2) throw new RiscontroError('CONFIG', 'Choose at least two project IDs.');
      const reports = [];
      for (const id of ids) reports.push(await projectReport(config, store, id, period));
      print(
        {
          window: period,
          reports,
          warning: 'Independent source metrics, not an attributed conversion funnel.',
        },
        reports.map(markdownReport).join('\n\n---\n\n'),
      );
      return 0;
    }
    if (command === 'portfolio') {
      print(await portfolio(config, store, period));
      return 0;
    }
    if (command === 'export') {
      if (!v.out)
        throw new RiscontroError(
          'CONFIG',
          'Use --out FILE for the private export. Store it outside the public repository.',
        );
      await writeFile(v.out, JSON.stringify(await store.export()), { flag: 'wx', mode: 0o600 });
      console.log(
        `Private export written to ${v.out}. It contains collected analytics; it is not a public report.`,
      );
      return 0;
    }
    if (command === 'annotate') {
      if (!v.resource || !v.title)
        throw new RiscontroError('CONFIG', 'Annotations require --resource and --title.');
      await store.addAnnotation({
        id: crypto.randomUUID(),
        resourceId: v.resource,
        title: v.title,
        date: v.date ?? today,
        kind: 'note',
      });
      console.log('Annotation stored. This marks context, not causal attribution.');
      return 0;
    }
    if (command === 'compact') {
      await store.compact();
      console.log('Unreachable staging rows compacted; active history was not pruned.');
      return 0;
    }
    if (command === 'serve' || (isDemo && v.serve)) {
      const configuredToken = dashboardToken(process.env);
      const host = v.host ?? '127.0.0.1';
      const publicOrigin = v['public-origin'];
      if (!['127.0.0.1', '::1', 'localhost'].includes(host) && !configuredToken)
        throw new RiscontroError(
          'AUTH',
          'Non-loopback serving requires an explicitly configured strong RISCONTRO_API_TOKEN.',
        );
      // Keep the displayable, newly generated local token separate from the
      // operator-provided secret. Never send configured credentials to output.
      const localToken =
        configuredToken === undefined ? randomBytes(32).toString('hex') : undefined;
      const token = configuredToken ?? localToken!;
      const server = await startServer(config, store, process.env, {
        port: numeric(v.port, 4177),
        host,
        publicOrigin,
        token,
        bindings,
      });
      hold = true;
      if (localToken !== undefined) console.log(`One-session local access token: ${localToken}`);
      console.log(
        `Private ${config.demo ? 'SYNTHETIC demo' : 'project'} dashboard: ${publicOrigin ?? `http://${host}:${numeric(v.port, 4177)}`}`,
      );
      const stop = () =>
        server.close(() => {
          store.driver.close?.();
          process.exit(0);
        });
      process.once('SIGTERM', stop);
      process.once('SIGINT', stop);
      return 0;
    }
    throw new RiscontroError('CONFIG', 'Unknown command. Run riscontro --help.');
  } finally {
    if (!hold) store.driver.close?.();
  }
}
// npm installs the CLI as a node_modules/.bin symlink, so compare real paths:
// a resolved symlink path never equals this module and the CLI would exit silently.
const invokedDirectly = (argv1: string | undefined): boolean => {
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (invokedDirectly(process.argv[1])) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      const clean = safeError(error);
      console.error(`${clean.code}: ${clean.message}`);
      process.exitCode = 1;
    });
}
