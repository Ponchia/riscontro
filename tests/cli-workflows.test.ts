import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, symlinkSync } from 'node:fs';
import { fixture } from './helpers.js';
import { Store } from '../src/storage/store.js';
import { SqliteDriver } from '../src/storage/sqlite.js';
const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const loader = import.meta.resolve('tsx');
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'pulse-cli-contract-'));
  writeFileSync(join(dir, 'pulse.config.json'), JSON.stringify(fixture('npm')));
  return dir;
}
function run(dir: string, args: string[]) {
  return spawnSync(process.execPath, ['--import', loader, cli, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, TZ: 'UTC' },
    timeout: 15000,
  });
}
test('new defaults use Riscontro and existing Pulse installations stay in place', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'riscontro-upgrade-'));
  try {
    const config = join(dir, 'riscontro.config.json'),
      legacy = join(dir, 'pulse.config.json');
    const currentDB = join(dir, '.riscontro', 'riscontro.db'),
      oldDB = join(dir, '.pulse', 'pulse.db');
    const init = run(dir, ['init']);
    assert.equal(init.status, 0, init.stderr);
    const setup = JSON.parse(readFileSync(config, 'utf8'));
    assert.equal(setup.projects[0].id, 'riscontro');
    assert.equal(setup.projects[0].label, 'Riscontro');
    assert.equal(run(dir, ['validate']).status, 0);
    const fresh = run(dir, ['report', 'riscontro', '--json']);
    assert.equal(fresh.status, 0, fresh.stderr);
    assert.equal(existsSync(currentDB), true);
    assert.equal(existsSync(oldDB), false);
    mkdirSync(join(dir, '.pulse'));
    renameSync(currentDB, oldDB);
    renameSync(config, legacy);
    assert.equal(run(dir, ['validate']).status, 0);
    assert.match(run(dir, ['init']).stderr, /already exists/);
    assert.equal(existsSync(config), false);
    // An empty new directory must never hide the old database.
    const report = run(dir, ['report', 'riscontro', '--json']);
    assert.equal(report.status, 0, report.stderr);
    assert.equal(JSON.parse(report.stdout).project.id, 'riscontro');
    assert.equal(existsSync(currentDB), false);
    writeFileSync(config, JSON.stringify(setup));
    assert.match(run(dir, ['report', 'riscontro']).stderr, /--config/);
    assert.equal(run(dir, ['validate', '--config', config]).status, 0);
    writeFileSync(currentDB, '');
    assert.match(run(dir, ['report', 'riscontro']).stderr, /--db/);
    assert.equal(run(dir, ['report', 'riscontro', '--db', oldDB, '--config', legacy]).status, 0);
    assert.equal(statSync(currentDB).size, 0);
    assert.equal(run(dir, ['digest', 'weekly', '--demo']).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('pilot CLI previews without files, provisions once, and checks routes without printing keys', () => {
  const dir = setup();
  try {
    const args = ['pilot-init', 'studio-a', '--config', 'pulse.config.json', '--root', dir];
    const route = join(dir, 'pilot.routes.json');
    const folder = join(dir, 'studio-a');
    const preview = run(dir, args);
    assert.equal(preview.status, 0);
    assert.equal(JSON.parse(preview.stdout).mode, 'preview');
    assert.equal(existsSync(folder), false);
    const created = run(dir, [...args, '--apply']);
    assert.equal(created.status, 0);
    const keyFile = join(folder, 'dashboard.env');
    const key = readFileSync(keyFile, 'utf8').trim().split('=')[1]!;
    assert.ok(key.length === 64 && !created.stdout.includes(key) && !created.stderr.includes(key));
    assert.equal(existsSync(join(folder, 'collector.env')), false);
    const policy = join(dir, 'pilot.collection.json');
    writeFileSync(
      policy,
      JSON.stringify({
        owners: ['studio-a'],
        maxJobs: 1,
        requestsPerOwner: 2,
        requestsPerDay: 5,
        providers: { npm: 5 },
      }),
    );
    const batch = run(dir, ['collect-batch', '--root', dir, '--input', policy]);
    assert.equal(batch.status, 0);
    assert.equal(JSON.parse(batch.stdout).outcomes[0].status, 'ready');
    assert.equal(JSON.parse(batch.stdout).requests, 0);
    assert.equal(existsSync(join(dir, '.collection.db')), false);
    const usage = run(dir, ['compact-batch', '--root', dir, '--input', policy, '--max-mib', '10']);
    assert.equal(usage.status, 0);
    assert.equal(JSON.parse(usage.stdout).mode, 'preview');
    assert.ok(JSON.parse(usage.stdout).bytes > 0);
    assert.ok(!usage.stdout.includes(key) && !usage.stdout.includes('studio-a'));
    if (process.platform !== 'win32') assert.equal(statSync(keyFile).mode & 0o077, 0);
    assert.equal(run(dir, [...args, '--apply']).status, 1);
    assert.ok(readFileSync(keyFile, 'utf8').includes(key));
    const rotate = ['pilot-rotate', 'studio-a', '--root', dir];
    assert.equal(run(dir, rotate).status, 0);
    assert.ok(readFileSync(keyFile, 'utf8').includes(key));
    const rotated = run(dir, [...rotate, '--apply']);
    assert.equal(rotated.status, 0);
    const replacement = readFileSync(keyFile, 'utf8').trim().split('=')[1]!;
    assert.ok(replacement !== key && replacement.length === 64);
    assert.ok(!rotated.stdout.includes(replacement) && !rotated.stderr.includes(replacement));
    const check = ['serve-pilot', '--root', dir, '--input', route, '--check'];
    writeFileSync(route, JSON.stringify([{ id: 'studio-a', origin: 'https://a.example.invalid' }]));
    const result = run(dir, check);
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), { installations: 1, checked: true });
    assert.equal(run(dir, [...check, '--host', '0.0.0.0']).status, 1);
    for (const origin of [
      'http://a.example.invalid',
      'https://a.example.invalid/path',
      'https://*.example.invalid',
      'https://a.example.invalid:444',
    ]) {
      writeFileSync(route, JSON.stringify([{ id: 'studio-a', origin }]));
      assert.equal(run(dir, check).status, 1);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('history CLI previews offline, applies explicitly and does not advance live history from a file', () => {
  const dir = setup();
  try {
    const file = join(dir, 'history.json');
    writeFileSync(
      file,
      JSON.stringify({
        package: '@example/package',
        start: '2024-01-01',
        end: '2024-01-01',
        downloads: [{ day: '2024-01-01', downloads: 9 }],
      }),
    );
    const args = ['import-history', '--resource', 'source', '--input', file, '--json'];
    const runJson = (a: string[]) => {
      const r = run(dir, a);
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    };
    const template = runJson(['history-template', '--resource', 'source']);
    assert.deepEqual(template.downloads, []);
    assert.equal(template.package, '@example/package');
    assert.equal(runJson(args).newDays, 1);
    assert.equal(existsSync(join(dir, '.pulse')), false);
    assert.equal(existsSync(join(dir, '.riscontro')), false);
    assert.equal(runJson([...args, '--apply']).mode, 'apply');
    assert.equal(runJson(args).skippedPublishedDays, 1);
    assert.equal(runJson(args).matchingDays, 1);
    const sheet = join(dir, 'history.csv');
    const templateArgs = [
      'history-template',
      '--resource',
      'source',
      '--format',
      'csv',
      '--from',
      '2024-01-01',
      '--to',
      '2024-01-03',
      '--out',
      sheet,
    ];
    assert.equal(run(dir, templateArgs).status, 0);
    if (process.platform !== 'win32') assert.equal(statSync(sheet).mode & 0o077, 0);
    const draft = readFileSync(sheet, 'utf8');
    assert.match(
      draft,
      /^source,calendar,date,downloads\r\n"npm:@example\/package","day:UTC",2024-01-01,\r\n/,
    );
    const csv = '\ufeff' + draft.replace('01-01,', '01-01,"19"').replace('01-03,', '01-03,0');
    writeFileSync(sheet, csv);
    assert.equal(run(dir, templateArgs).status, 1);
    assert.equal(readFileSync(sheet, 'utf8'), csv);
    const apply = [
      'import-history',
      '--resource',
      'source',
      '--input',
      sheet,
      '--input-format',
      'csv',
      '--json',
      '--apply',
    ];
    const blocked = run(dir, [...apply, '--fail-on-conflict']);
    assert.equal(blocked.status, 2, blocked.stderr);
    assert.equal(JSON.parse(blocked.stdout).publishedDays, 0);
    const result = run(
      dir,
      apply.filter((arg) => arg !== '--json'),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Days added 1\./);
    assert.match(result.stdout, /Differing days 1 .*2024-01-01/);
    assert.match(result.stdout, /Missing from file · 2024-01-02/);
    assert.deepEqual(runJson(['history-next']), { mode: 'preview', pending: 0, job: null });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('batch CLI isolates per-owner failures, rejects unsafe lists, and never prints findings', async () => {
  const dir = setup();
  try {
    const config = fixture('npm');
    config.demo = true;
    config.projects[0]!.label = 'Confidential synthetic label';
    const folder = join(dir, 'private-owner');
    const output = join(folder, 'digests');
    mkdirSync(output, { recursive: true });
    writeFileSync(join(folder, 'pulse.config.json'), JSON.stringify(config));
    const store = new Store(new SqliteDriver(join(folder, 'data', 'pulse.db')));
    try {
      await store.migrate();
      await store.register(config);
    } finally {
      store.driver.close?.();
    }
    const file = join(dir, 'list.json');
    const args = ['digest-batch', 'weekly', '--root', dir, '--input', file, '--compact'];
    for (const list of [
      ['../owner'],
      ['private-owner', 'private-owner'],
      Array.from({ length: 101 }, (_, i) => 'id-' + i),
    ]) {
      writeFileSync(file, JSON.stringify(list));
      assert.equal(run(dir, [...args, '--apply']).status, 1);
    }
    if (process.platform !== 'win32') symlinkSync(folder, join(dir, 'alias'), 'dir');
    writeFileSync(file, JSON.stringify(['alias', 'private-owner']));
    const preview = run(dir, args);
    assert.equal(preview.status, 2, preview.stderr);
    assert.deepEqual(
      JSON.parse(preview.stdout).outcomes.map((o: { status: string }) => o.status),
      ['Failed', 'Ready'],
    );
    assert.deepEqual(readdirSync(output), []);
    for (const status of ['Created', 'Unchanged']) {
      const result = run(dir, [...args, '--apply']);
      assert.equal(result.status, 2);
      assert.doesNotMatch(result.stdout + result.stderr, /Confidential|private-owner|alias/);
      assert.equal(JSON.parse(result.stdout).outcomes[1].status, status);
      assert.equal(readdirSync(output).length, 1);
      assert.match(
        readFileSync(join(output, readdirSync(output)[0]!), 'utf8'),
        /Confidential synthetic label/,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('invalid digest options are rejected before opening a database or writing a report', () => {
  const dir = setup();
  try {
    for (const flags of [
      ['daily'],
      ['weekly', '--days', '5'],
      ['monthly', '--archive', 'reports', '--json'],
      ['weekly', '--compact', '--json'],
      ['weekly', '--demo', '--db', 'other.db'],
    ]) {
      const result = run(dir, ['digest', ...flags]);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.doesNotMatch(result.stderr, /cannot open/i);
    }
    for (const path of ['.pulse', '.riscontro', 'reports', 'other.db'])
      assert.equal(existsSync(join(dir, path)), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
for (const command of [
  ['validate', '--json'],
  ['plan', '--json'],
  ['sync', '--dry-run', '--json'],
  ['backfill', '--dry-run', '--from', '2026-10-01', '--to', '2026-10-03', '--json'],
])
  test(`${command.join(' ')} is offline and does not create a database`, () => {
    const dir = setup();
    try {
      const r = run(dir, command);
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotThrow(() => JSON.parse(r.stdout));
      assert.equal(existsSync(join(dir, '.pulse')), false);
      assert.equal(existsSync(join(dir, '.riscontro')), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
for (const args of [
  ['nonsense'],
  ['report', 'project', '--format', 'xml'],
  ['brief', '--format', 'csv'],
  ['review', '--format', 'csv'],
  ['report', 'project', '--json', '--format', 'csv'],
  ['sync', '--chunk-days', '2'],
  ['validate', '--out', 'ignored.md'],
])
  test(`invalid CLI input fails without changing history: ${args.join(' ')}`, () => {
    const dir = setup();
    try {
      const r = run(dir, args);
      assert.equal(r.status, 1);
      assert.equal(existsSync(join(dir, '.pulse')), false);
      assert.equal(existsSync(join(dir, '.riscontro')), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
test('report and briefing file output is private, exclusive and machine-readable', () => {
  const dir = setup();
  try {
    const path = join(dir, 'private.csv');
    let r = run(dir, ['report', 'project', '--format', 'csv', '--out', path]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(readFileSync(path, 'utf8'), /^"project","resource","metric"/);
    if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
    const original = readFileSync(path, 'utf8');
    r = run(dir, ['report', 'project', '--format', 'json', '--out', path]);
    assert.equal(r.status, 1);
    assert.equal(readFileSync(path, 'utf8'), original);
    r = run(dir, ['brief', 'project', '--json', '--from', '2026-10-12', '--to', '2026-10-13']);
    assert.equal(r.status, 0, r.stderr);
    const brief = JSON.parse(r.stdout);
    assert.equal(brief.project.id, 'project');
    assert.deepEqual(brief.window, { from: '2026-10-12', to: '2026-10-13' });
    assert.ok(brief.findings.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('owner review CLI supports bounded private JSON and Markdown output', () => {
  const dir = setup();
  try {
    const output = join(dir, 'owner-review.md');
    let result = run(dir, [
      'review',
      '--days',
      '2',
      '--to',
      '2026-10-13',
      '--format',
      'markdown',
      '--out',
      output,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(output, 'utf8'), /Riscontro — owner review/);
    if (process.platform !== 'win32') assert.equal(statSync(output).mode & 0o777, 0o600);
    const preserved = readFileSync(output, 'utf8');
    result = run(dir, [
      'review',
      '--days',
      '2',
      '--to',
      '2026-10-13',
      '--format',
      'json',
      '--out',
      output,
    ]);
    assert.equal(result.status, 1, 'private output is exclusive; no silent overwrite');
    assert.equal(readFileSync(output, 'utf8'), preserved);
    result = run(dir, ['review', '--days', '2', '--to', '2026-10-13', '--json']);
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.projects.length, 1);
    assert.equal(parsed.projects[0].project.id, 'project');
    assert.deepEqual(parsed.window, { from: '2026-10-12', to: '2026-10-13' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('probe validates its source selection before opening a database or making requests', () => {
  const dir = setup();
  try {
    const r = run(dir, ['probe', '--resource', 'nonexistent', '--json']);
    assert.equal(r.status, 1);
    assert.equal(existsSync(join(dir, '.pulse')), false);
    assert.equal(existsSync(join(dir, '.riscontro')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const failSecond of [false, true])
  test(`bounded CLI backfill ${failSecond ? 'retains the first chunk when the second fails' : 'publishes independent synthetic date chunks'}`, () => {
    const dir = setup();
    try {
      const stub = join(dir, 'synthetic-provider.mjs');
      writeFileSync(
        stub,
        `
      import { appendFileSync } from 'node:fs';
      globalThis.fetch=async(input)=>{
        appendFileSync(${JSON.stringify(join(dir, 'requests.txt'))},'request\\n');
        const url=new URL(String(input));
        if(url.hostname!=='api.npmjs.org') throw new Error('Unexpected provider in synthetic CLI test');
        const dates=/range\\/(\\d{4}-\\d{2}-\\d{2}):(\\d{4}-\\d{2}-\\d{2})/.exec(url.pathname);
        if(!dates)throw new Error('Missing bounded date range');
        const [,start,end]=dates;
        if(${JSON.stringify(failSecond)}&&start==='2026-10-03')return new Response('{}',{status:403});
        const downloads=[];
        for(let date=new Date(start+'T00:00:00Z');date<=new Date(end+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+1))downloads.push({day:date.toISOString().slice(0,10),downloads:1});
        return Response.json({start,end,package:'@example/package',downloads});
      };
    `,
      );
      const result = spawnSync(
        process.execPath,
        [
          '--import',
          stub,
          '--import',
          loader,
          cli,
          'backfill',
          '--from',
          '2026-10-01',
          '--to',
          '2026-10-04',
          '--chunk-days',
          '2',
          '--max-jobs',
          '4',
          '--json',
        ],
        {
          cwd: dir,
          encoding: 'utf8',
          timeout: 15000,
          env: { PATH: process.env.PATH, HOME: dir, TZ: 'UTC' },
        },
      );
      assert.equal(result.status, failSecond ? 2 : 0, result.stderr);
      const output = JSON.parse(result.stdout);
      assert.equal(output.plan.totalJobs, 2);
      assert.deepEqual(
        output.results.map((x: { status: string }) => x.status),
        failSecond ? ['success', 'failed'] : ['success', 'success'],
      );
      const report = JSON.parse(
        run(dir, ['report', 'project', '--from', '2026-10-01', '--to', '2026-10-04', '--json'])
          .stdout,
      );
      assert.equal(
        report.cards.find((x: { metric: string }) => x.metric === 'npm.downloads').value,
        failSecond ? 2 : 4,
      );
      assert.equal(readFileSync(join(dir, 'requests.txt'), 'utf8').trim().split('\n').length, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
test('backfill refuses an over-budget plan before any provider call', () => {
  const dir = setup();
  try {
    const stub = join(dir, 'no-network.mjs');
    writeFileSync(stub, `globalThis.fetch=()=>{throw Error('No provider calls may run');};`);
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        stub,
        '--import',
        loader,
        cli,
        'backfill',
        '--from',
        '2026-10-01',
        '--to',
        '2026-10-04',
        '--chunk-days',
        '1',
        '--max-jobs',
        '1',
      ],
      {
        cwd: dir,
        encoding: 'utf8',
        timeout: 15000,
        env: { PATH: process.env.PATH, HOME: dir, TZ: 'UTC' },
      },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ROW_LIMIT/);
    assert.match(result.stderr, /no provider requests/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dry-run and real sync use the same custom lookback anchored to --to', () => {
  const dir = setup();
  try {
    const config = fixture('npm');
    config.settings.lookbackDays = 3;
    writeFileSync(join(dir, 'pulse.config.json'), JSON.stringify(config));
    const preview = run(dir, ['sync', '--to', '2026-10-05', '--dry-run', '--json']);
    assert.equal(preview.status, 0, preview.stderr);
    assert.deepEqual(JSON.parse(preview.stdout).jobs[0].window, {
      from: '2026-10-03',
      to: '2026-10-05',
    });
    assert.equal(existsSync(join(dir, '.pulse')), false);
    assert.equal(existsSync(join(dir, '.riscontro')), false);
    const stub = join(dir, 'matching-window.mjs');
    writeFileSync(
      stub,
      `globalThis.fetch=async(input)=>{const url=String(input);if(!url.includes('/2026-10-03:2026-10-05/'))throw Error('Window did not match dry-run');return Response.json({package:'@example/package',start:'2026-10-03',end:'2026-10-05',downloads:[{day:'2026-10-03',downloads:1},{day:'2026-10-04',downloads:1},{day:'2026-10-05',downloads:1}]});};`,
    );
    const actual = spawnSync(
      process.execPath,
      ['--import', stub, '--import', loader, cli, 'sync', '--to', '2026-10-05', '--json'],
      {
        cwd: dir,
        encoding: 'utf8',
        timeout: 15000,
        env: { PATH: process.env.PATH, HOME: dir, TZ: 'UTC' },
      },
    );
    assert.equal(actual.status, 0, actual.stderr);
    assert.equal(JSON.parse(actual.stdout)[0].rows, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('observed coverage CLI reads registered history without changing it or creating a missing database', async () => {
  const dir = setup();
  try {
    const config = fixture('npm');
    const db = join(dir, 'existing.db');
    const store = new Store(new SqliteDriver(db));
    try {
      await store.migrate();
      await store.register(config);
    } finally {
      store.driver.close?.();
    }
    const inventory = join(dir, 'inventory.json');
    writeFileSync(
      inventory,
      JSON.stringify({
        version: 1,
        resources: [
          { provider: 'npm', package: '@example/package' },
          { provider: 'github', repository: 'example/unconfigured', groups: ['views'] },
        ],
      }),
    );
    const before = readFileSync(db);
    const result = run(dir, ['coverage-report', '--db', db, '--input', inventory, '--json']);
    assert.equal(result.status, 2, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.summary.intendedDatasets, 2);
    assert.equal(report.summary.configuredDatasets, 1);
    assert.equal(report.summary.neverPublishedDatasets, 2);
    assert.deepEqual(readFileSync(db), before);
    writeFileSync(
      join(dir, 'pulse.config.json'),
      JSON.stringify({
        ...config,
        projects: config.projects.map((p) => ({ ...p, label: 'Changed mapping' })),
      }),
    );
    const conflict = run(dir, [
      'coverage-report',
      '--db',
      db,
      '--config',
      'pulse.config.json',
      '--input',
      inventory,
    ]);
    assert.equal(conflict.status, 1);
    assert.match(conflict.stderr, /CONFLICT:/);
    assert.deepEqual(readFileSync(db), before);
    const missing = run(dir, [
      'coverage-report',
      '--db',
      'missing/history.db',
      '--input',
      inventory,
    ]);
    assert.equal(missing.status, 1);
    assert.equal(existsSync(join(dir, 'missing')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
