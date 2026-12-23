import { test, expect } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { accounts, Accounts, type Invitation } from '../../src/hosted/accounts.js';
import { HostedService } from '../../src/hosted/service.js';
import { HostedJobs } from '../../src/hosted/jobs.js';
import { lastWeek } from '../../src/hosted/history.js';
import { weekLink } from '../../src/hosted/note.js';
import { listenForReports } from '../../src/server.js';
import { sheet } from '../export-files.js';

test('invited business and project owners onboard from a phone without a CLI or a provider key', async ({
  page,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'hosted-browser-'));
  const db = await accounts(root);
  const site = 'practice@example.org',
    connected = 'connected@example.org',
    project = 'library@example.org';
  let code = '';
  const users = new Accounts(
    db,
    new Map<string, Invitation | undefined>([
      [
        connected,
        {
          cloudflare: {
            host: 'office.example',
            accountId: 'a'.repeat(32),
            siteTag: 'b'.repeat(32),
            token: 'synthetic',
          },
        },
      ],
      [
        site,
        {
          search: {
            host: 'practice.example',
            clientId: 'synthetic',
            clientSecret: 'synthetic',
            refreshToken: 'synthetic',
          },
        },
      ],
      [project, undefined],
    ]),
    async (_to, _subject, body) => {
      code = body.split('\n')[2]!;
    },
  );
  const server = await listenForReports('127.0.0.1', 0, (host) => {
    if (host !== new URL(origin).host) return;
    return { base: origin, respond: (req) => new HostedService(root, users, origin).respond(req) };
  });
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    await page.setViewportSize({ width: 320, height: 820 });
    await page.goto(origin + '/login');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    // Page names are unique. Each one opens from its section.
    const sections: Record<string, string> = {
      Overview: 'Home',
      'Weekly review': 'Home',
      Trends: 'Home',
      Acquisition: 'Home',
      Portfolio: 'Home',
      Connections: 'Sources',
      'Import data': 'Sources',
      Campaigns: 'Sources',
      Preferences: 'Settings',
      Workspaces: 'Settings',
    };
    async function go(name: string) {
      await button(sections[name]!).click();
      await button(name).click();
    }
    async function login(email: string) {
      await page.getByLabel('Email address').fill(email);
      await button('Email me a code').click();
      await expect(page.getByLabel('Sign-in code')).toBeVisible();
      await page.getByLabel('Sign-in code').fill(code);
      await button('Open workspace').click();
      await expect(button('Business website')).toBeVisible();
    }
    await login(site);
    await button('Business website').click();
    await page.getByLabel('Website address').fill('https://practice.example/');
    await button('Create website workspace').click();
    await expect(page.getByRole('heading', { name: 'practice.example' })).toBeVisible();
    await page.getByRole('link', { name: 'Manage automatic search counts' }).click();
    await button('Connect search').click();
    await expect(page.locator('#sourceRows')).toContainText('Waiting for the first check');
    await new HostedJobs(
      root,
      users,
      origin,
      async () => new Response(null, { status: 403 }),
    ).tick();
    for (const [path, action, advice] of [
      ['me', 'Refresh status', 'Nothing was changed.'],
      ['discovery', 'Disconnect search', 'Check your workspace before trying again.'],
    ] as const) {
      await page.route(
        origin + '/account/' + path,
        (route) =>
          route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' }),
        { times: 1 },
      );
      await button(action).click();
      await expect(page.getByRole('alert')).toHaveText(
        'The server returned an unreadable answer (502). ' + advice,
      );
    }
    await button('Refresh status').click();
    await expect(page.locator('#sourceRows')).toContainText('Saved weeks are unchanged');
    await button('Disconnect search').click();
    await expect(button('Connect search')).toBeFocused();
    await expect(page.locator('#sourceRows')).toContainText('Off.');
    await go('Overview');
    await page.getByLabel('Website visits').fill('67');
    await page.getByLabel('Bookings', { exact: true }).fill('0');
    await button('Save week').click();
    await expect(page.getByText(/On a phone, start/)).toBeVisible();
    await expect(page.locator('#outcomes')).toHaveText('0');
    await page.getByLabel('Bookings per week').fill('5');
    await button('Save target').click();
    await expect(page.locator('#targetSummary')).toContainText('5 below target');
    const dates = await page
      .locator('#weeks option')
      .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
    expect(dates).toHaveLength(52);
    const csv = [
      'week_start,visits,bookings,change',
      ...dates.slice(0, 8).map((d) => d + ',80,5,'),
    ].join('\n');
    await go('Import data');
    await page.getByText('Import past weeks', { exact: true }).click();
    await page
      .getByLabel('Choose a CSV')
      .setInputFiles({ name: 'weekly.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await button('Preview import').click();
    await expect(page.getByText('7 weeks ready')).toBeVisible();
    await expect(page.getByText(/Conflict · skipped/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await button('Import ready weeks').click();
    await expect(page.getByText('7 weeks imported.')).toBeVisible();
    const older = (weeks: number, day: number) =>
      new Date(Date.parse(dates[weeks]!) + day * 86400000).toISOString().slice(0, 10);
    const sent: string[] = [];
    page.on('request', (request) => sent.push(request.postData() ?? ''));
    await page.getByLabel('Choose a sales or booking file').setInputFiles({
      name: 'orders.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        [
          'Order ID,Buyer,Status,Created at',
          'A1,Private Person,paid,' + older(11, 0),
          'A2,Private Person,cancelled,' + older(11, 2),
          'A3,Private Person,paid,' + older(10, 6),
        ].join('\n'),
      ),
    });
    await expect(page.getByLabel('cancelled · 1')).not.toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await button('Count weeks').click();
    await expect(page.getByText('2 weeks ready')).toBeVisible();
    await expect(page.getByText(/2 bookings in 2 complete weeks/)).toBeVisible();
    await button('Import ready weeks').click();
    await expect(page.getByText('2 weeks imported.')).toBeVisible();
    expect(sent.join()).not.toMatch(/Private Person|A1/);
    await go('Overview');
    await expect(page.locator('#targetSummary')).toContainText('3 of the last 4');
    await expect(page.locator('#outcomes')).toHaveText('0');
    await page.getByLabel('History shown').selectOption('52');
    await expect(page.locator('#history tr')).toHaveCount(52);
    await page.locator('#trendRows button').first().click();
    await expect(page.locator('#weeks')).toHaveValue(dates[7]!);
    await page.getByLabel('Bookings', { exact: true }).fill('8');
    await button('Update week').click();
    await expect(page.getByText(/Week saved/)).toBeVisible();
    await button('Add search or listing counts').click();
    await page.getByLabel('Search impressions', { exact: true }).fill('240');
    await page.getByLabel('Search clicks', { exact: true }).fill('0');
    await page.getByLabel('Website clicks from listing').fill('12');
    await button('Update week').click();
    await expect(page.locator('#steps summary').first()).toHaveText(
      'Review how your pages appear in search',
    );
    await page.locator('#steps button').first().click();
    await expect(page.locator('#steps')).toContainText('Search clicks · 0 before the change');
    await page.reload();
    await expect(page.locator('#suggestion')).toContainText('first full week');
    await button('Stop tracking').click();
    await expect(page.locator('#steps summary').first()).toBeVisible();
    await expect(page.locator('#discoveryStats')).toContainText('Listing clicks');
    await go('Preferences');
    await page.getByLabel('Email my weekly review').check();
    await button('Save preferences').click();
    await expect(page.getByText('Preferences saved.')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Email my weekly review')).toBeChecked();
    await go('Import data');
    await page.getByLabel('Daily or GA4 CSV').setInputFiles({
      name: 'ga.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Date,Sessions,Key events\n' + dates[0]!.replaceAll('-', '') + ',12,2'),
    });
    await button('Preview daily totals').click();
    await expect(page.locator('#activePanel')).toContainText('2 changes');
    await button('Save reviewed totals').click();
    await expect(page.getByText(/Totals saved/)).toBeVisible();
    await page.getByText('Count verified Netlify enquiries', { exact: true }).click();
    const bodies: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'POST') bodies.push(req.postData() ?? '');
    });
    const stamp = dates[0] + 'T12:00:00Z';
    await page.getByLabel('Verified Netlify CSV').setInputFiles({
      name: 'private-name.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'created_at,id,message,email\n' + stamp + ',hidden-id,"first,\nsecond",private@example.org',
      ),
    });
    await page.getByLabel('Reporting time zone').selectOption('Europe/Zurich');
    await button('Count enquiries on this device').click();
    await expect(button('Preview enquiry totals')).toBeVisible();
    const output = page.waitForEvent('download');
    await button('Download counts only').click();
    const counts = await (await output).createReadStream();
    const chunks: Buffer[] = [];
    for await (const part of counts) chunks.push(part);
    expect(Buffer.concat(chunks).toString()).toBe(
      'date,source,metric,count,tag\n' + dates[0] + ',netlify,enquiries,1,Europe-Zurich',
    );
    expect(bodies).toEqual([]);
    await button('Preview enquiry totals').click();
    await expect(page.locator('#activePanel')).toContainText('netlify enquiries Europe-Zurich');
    await button('Save reviewed totals').click();
    await expect(page.getByText(/Totals saved/)).toBeVisible();
    expect(bodies).toHaveLength(2);
    for (const body of bodies)
      expect(JSON.parse(body).value.rows).toEqual([
        { day: dates[0], source: 'netlify', metric: 'enquiries', tag: 'Europe-Zurich', count: 1 },
      ]);
    expect(bodies.join('')).not.toMatch(/hidden-id|private|first,|second|12:00/);
    await go('Weekly review');
    await expect(page.locator('#activePanel')).toContainText('Netlify Forms');
    await expect(page.locator('#activePanel')).toContainText('Google Analytics 4');
    await expect(page.locator('#activePanel')).toContainText('1/7');
    await go('Trends');
    const tools = page.locator('#activePanel');
    await tools
      .getByRole('combobox', { name: 'Measure', exact: true })
      .selectOption('weekly/bookings/');
    await tools.getByRole('combobox', { name: 'Weeks per period', exact: true }).selectOption('1');
    await expect(tools.locator('.plot-line')).toHaveCount(2);
    await tools.getByText('Add a milestone', { exact: true }).click();
    await tools.getByLabel('Milestone date').fill(dates[1]!);
    await button('Save milestone').click();
    await expect(tools.locator('.week-event')).toContainText(['Sent newsletter']);
    await tools.getByRole('combobox', { name: 'Weeks per period' }).selectOption('1');
    await tools.getByRole('combobox', { name: 'Compare around' }).selectOption({ index: 1 });
    await expect(tools).toContainText('excluded.');
    await expect(tools.locator('.plot-line')).toHaveCount(2);
    await tools.getByRole('combobox', { name: 'Also show' }).selectOption('weekly/visits/');
    await expect(tools.locator('.period-tiles')).toHaveCount(2);
    await expect(tools.locator('.plot-line.secondary')).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await button('Pin to portfolio').click();
    await expect(button('Unpin from portfolio')).toBeVisible();
    await expect(tools.getByRole('combobox', { name: 'Measure', exact: true })).toHaveValue(
      'weekly/bookings/',
    );
    const weeklyFile = page.waitForEvent('download');
    await button('Download 52 weeks').click();
    const weeklyStream = await (await weeklyFile).createReadStream();
    const weeklyChunks: Buffer[] = [];
    for await (const part of weeklyStream) weeklyChunks.push(part);
    expect(Buffer.concat(weeklyChunks).toString().trim().split('\n')).toHaveLength(53);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await go('Campaigns');
    await page.getByLabel('Campaign ID', { exact: true }).fill('workshop');
    await page.getByLabel('Source', { exact: true }).fill('linkedin');
    await page.getByLabel('Medium', { exact: true }).fill('social');
    await button('Build link').click();
    await expect(page.locator('#activePanel')).toContainText(
      'utm_campaign=workshop&utm_source=linkedin&utm_medium=social',
    );
    const dated = Array.from(
      { length: 14 },
      (_, i) => new Date(Date.parse(dates[1]!) + 86400000 * i),
    );
    await go('Import data');
    await page.getByLabel('Daily or GA4 CSV').setInputFiles({
      name: 'placement.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        [
          'Date,Session campaign,Sessions,Key events',
          ...dated.map(
            (d, i) =>
              d.toISOString().slice(0, 10) +
              ',workshop,' +
              (i < 7 ? '6,1' : i === 10 ? ',1' : '8,1'),
          ),
        ].join('\n'),
      ),
    });
    await button('Preview daily totals').click();
    await expect(tools).toContainText('27 changes');
    await button('Save reviewed totals').click();
    await expect(page.getByText(/Totals saved/)).toBeVisible();
    await tools.getByText('Google Business Profile history', { exact: true }).click();
    const profile = {
      privateNote: 'unused-private-field',
      multiDailyMetricTimeSeries: [
        {
          dailyMetricTimeSeries: [
            {
              dailyMetric: 'CALL_CLICKS',
              timeSeries: {
                datedValues: dated.map((d, i) => ({
                  date: {
                    year: d.getUTCFullYear(),
                    month: d.getUTCMonth() + 1,
                    day: d.getUTCDate(),
                  },
                  ...(i === 7 ? {} : { value: '2' }),
                })),
              },
            },
          ],
        },
      ],
    };
    await tools.getByLabel('Location ID').fill('practice');
    await tools.getByLabel('Business Profile JSON').setInputFiles({
      name: 'one.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(profile)),
    });
    await button('Preview profile totals').click();
    await expect(tools).toContainText('14 readings for practice');
    await tools.getByLabel('Location ID').fill('office');
    await expect(button('Save reviewed totals')).toHaveCount(0);
    await button('Preview profile totals').click();
    await button('Save reviewed totals').click();
    await expect(page.getByText(/Totals saved/)).toBeVisible();
    expect(bodies.join('')).not.toMatch(/unused-private-field|datedValues|one\.json/);
    await go('Acquisition');
    await expect(tools).toContainText('linkedin · social · /');
    const gapDay = dated[10]!.toISOString().slice(0, 10);
    await expect(tools).toContainText('Previous · 42');
    await expect(tools).toContainText('Selected · 6/7 days reported');
    await tools.getByText('1 missing date · Sessions · workshop', { exact: true }).click();
    await tools.getByText('Use a CSV instead', { exact: true }).click();
    const gapDownload = page.waitForEvent('download');
    await button('Download missing dates').click();
    const gapStream = await (await gapDownload).createReadStream();
    const gapBytes: Buffer[] = [];
    for await (const part of gapStream) gapBytes.push(part);
    expect(Buffer.concat(gapBytes).toString()).toBe(
      'date,source,metric,count,tag\r\n' + gapDay + ',campaign,sessions,,workshop\r\n',
    );
    await tools.getByLabel(gapDay, { exact: true }).fill('0');
    await button('Review missing readings').click();
    await expect(tools).toContainText('1 to add · 0 still missing');
    await tools.getByLabel(gapDay, { exact: true }).fill('8');
    await expect(button('Save missing readings')).toHaveCount(0);
    await button('Review missing readings').click();
    await button('Save missing readings').click();
    await expect(tools).toContainText('1 reading saved');
    await expect(tools).toContainText('42 → 56');
    await expect(tools).toContainText('12.5 events per 100 sessions');
    await expect(tools).toContainText('Sessions rose without more events');
    await tools.getByRole('combobox', { name: 'Compare', exact: true }).selectOption('profile');
    await expect(tools).toContainText('14 → 12');
    await expect(tools).toContainText('Call button clicks');
    await expect(tools).toContainText('listed phone number');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await button('Pin call button clicks · office').click();
    await expect(button('Unpin call button clicks · office')).toBeFocused();
    await go('Portfolio');
    await expect(tools).toContainText('Google Business Profile · call clicks · office');
    await go('Preferences');
    await page.getByLabel('Weekly summary language').selectOption('it');
    await button('Save report options').click();
    await button('Home').click();
    await expect(page.locator('.work-brief')).toContainText('Prenotazioni');
    await expect(page.locator('.acquisition-notice')).toContainText(
      'Campagna · workshop · Sessioni',
    );
    await button('Confronta i risultati').click();
    await expect(tools.locator('.highlight-placement')).toBeFocused();
    await expect(tools.locator('.highlight-placement')).toContainText('42 → 56');
    await button('Impostazioni').click();
    await button('Spazi di lavoro').click();
    await page.getByText('Add a workspace', { exact: true }).click();
    await page.getByLabel('New hostname').fill('second.example');
    await button('Add workspace').click();
    await expect(page.getByRole('heading', { name: 'second.example' })).toBeVisible();
    await go('Portfolio');
    await expect(tools.locator('.portfolio-card')).toHaveCount(2);
    await expect(tools).toContainText('Weekly check-in · bookings');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await button('Open practice.example').click();
    await expect(page.getByRole('heading', { name: 'practice.example' })).toBeVisible();
    await button('Home').click();
    await expect(page.locator('.work-brief')).toContainText('Prenotazioni');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await button('Sign out').click();
    await login(connected);
    await button('Create website workspace').click();
    await page.getByText('Track a dedicated page', { exact: true }).click();
    await page.getByLabel('Page path', { exact: true }).fill('/local');
    await button('Track page').click();
    await expect(page.locator('#landingRows')).toContainText('Business listing');
    await expect(page.locator('#landingRows')).toContainText('No usable readings');
    await page.reload();
    await expect(page.locator('#landingRows code')).toHaveText('/local');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await button('Stop tracking page for Business listing').click();
    await expect(page.locator('#landingRows')).toBeEmpty();
    await button('Sign out').click();
    await login(project);
    await button('Open-source project').click();
    await page.getByLabel('Project name').fill('Sample library');
    await page.getByLabel('npm package').fill('sample-library');
    await button('Create project workspace').click();
    await go('Import data');
    await tools.getByText('Recover package downloads', { exact: true }).click();
    await tools.getByRole('combobox', { name: 'Archive format' }).selectOption('json');
    const day = dates[1]!;
    await tools.getByLabel('Package history file').setInputFiles({
      name: 'sample.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          package: 'sample-library',
          start: day,
          end: day,
          downloads: [{ day, downloads: 12 }],
        }),
      ),
    });
    await button('Preview package history').click();
    await expect(tools).toContainText('1 new day');
    await button('Save package history').click();
    await expect(page.getByText(/History saved/)).toBeVisible();
    await go('Trends');
    await tools
      .getByRole('combobox', { name: 'Measure', exact: true })
      .selectOption('npm/downloads/archive');
    await expect(tools.locator('.week-plot')).toContainText('1/7 days · Partial');
    await expect(tools).toContainText('Incomplete comparison');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await go('Connections');
    await page.getByLabel('Exact package version').fill('1.2.3');
    await button('Track package version').click();
    await expect(page.locator('#activePanel')).toContainText('Due now.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await expect(page.locator('#connections')).toBeHidden();
    await go('Overview');
    await page.getByRole('link', { name: /Open dashboard/ }).click();
    await expect(page.getByRole('button', { name: 'Sample library', exact: true })).toBeVisible();
    await expect(page.getByText('practice.example')).toHaveCount(0);
    await page.getByRole('link', { name: 'My workspace' }).click();
    await expect(page.getByRole('heading', { name: 'Sample library' })).toBeVisible();
  } finally {
    server.closeAllConnections();
    server.close();
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('a creator sees what worked, adds a post by hand and keeps Home up to date on a phone', async ({
  page,
  browser,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'hosted-creator-'));
  const db = await accounts(root);
  let code = '';
  const users = new Accounts(
    db,
    new Map([['creator@example.org', undefined]]),
    async (_to, _s, body) => {
      code = body.split('\n')[2]!;
    },
    { vaultKey: 'v'.repeat(40) },
  );
  const letters = 'b'.repeat(32);
  const tests: string[] = [];
  const answer = async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.host === 'api.typeform.com')
      return Response.json({
        items: tests.map((utm_campaign) => ({
          submitted_at: new Date().toISOString(),
          hidden: { utm_campaign },
        })),
      });
    if (url.host !== 'api.beehiiv.com') return new Response(feed);
    if (new Headers(init?.headers).get('authorization') !== 'Bearer ' + letters)
      return new Response(null, { status: 401 });
    return Response.json({
      data: url.pathname.endsWith('/posts')
        ? [
            {
              id: 'post_1',
              title: 'Letter about pricing',
              publish_date: Math.floor(Date.now() / 1000) - 86400 * 9,
              stats: { email: { unique_opens: 45, unique_clicks: 8 } },
            },
          ]
        : [{ id: 'pub_1', name: 'Ada Letters' }],
    });
  };
  const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
  const feed =
    '<feed>' +
    Array.from(
      { length: 6 },
      (_, i) =>
        `<entry><yt:videoId>abcdefghij${i}</yt:videoId><title>Lesson ${i}</title><link rel="alternate" href="https://www.youtube.com/watch?v=x"/><published>${ago(8 + i * 5)}</published><media:statistics views="${i === 2 ? 900 : 300}"/></entry>`,
    ).join('') +
    '</feed>';
  const server = await listenForReports('127.0.0.1', 0, (host) => {
    if (host !== new URL(origin).host) return;
    return {
      base: origin,
      respond: (req) => new HostedService(root, users, origin, answer).respond(req),
    };
  });
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const width = () => page.evaluate(() => document.documentElement.scrollWidth);
  try {
    await page.setViewportSize({ width: 320, height: 820 });
    await page.goto(origin + '/login');
    await page.getByLabel('Email address').fill('other@example.org');
    await button('Email me a code').click();
    await button('Change email or resend').click();
    await expect(page.getByLabel('Email address')).toBeFocused();
    await page.getByLabel('Email address').fill('creator@example.org');
    await button('Email me a code').click();
    await page.getByLabel('Sign-in code').fill(code);
    await button('Open workspace').click();
    await page.getByLabel('Your name or brand').fill('Ada Studio');
    await page.getByLabel('Email me one result and one suggestion every week').check();
    await page.getByLabel('Your profile link').fill('not a link');
    await button('Create my workspace').click();
    await expect(page.locator('#problem')).toContainText('do not recognize this link');
    await page.getByLabel('Where do you publish?').selectOption('youtube');
    await button('Create my workspace').click();
    await expect(page.locator('#problem')).toContainText('Copy channel ID');
    await page.getByLabel('Where do you publish?').selectOption('');
    await page
      .getByLabel('Your profile link')
      .fill('https://www.youtube.com/channel/UC' + 'a'.repeat(22));
    await button('Create my workspace').click();
    const panel = page.locator('#activePanel');
    await expect(panel).toContainText('Follow up on “Lesson 2”');
    await expect(panel.locator('.post').first()).toContainText('3×');
    const [homeTab, settingsTab] = await Promise.all(
      ['Home', 'Settings'].map((name) => button(name).boundingBox()),
    );
    expect(settingsTab!.y).toBe(homeTab!.y); // One row on a small phone.
    expect(await width()).toBe(320);
    // A refused key leaves nothing behind and the form open to try again.
    await panel.getByText('Where you publish (1)').click();
    await panel.getByText('Connect a newsletter or podcast tool').click();
    await expect(panel).toContainText('In beehiiv open Settings, then API.');
    await panel.getByLabel('API key').fill('c'.repeat(32));
    await button('Test and connect').click();
    await expect(page.locator('body')).toContainText('beehiiv refused this key');
    await panel.getByLabel('API key').fill(letters);
    await button('Test and connect').click();
    await expect(panel).toContainText('Ada Letters');
    await expect(panel).toContainText('Letter about pricing');
    expect(await page.content()).not.toContain(letters);
    expect(await width()).toBe(320);
    // One suggestion a week, answered once and the same on Home.
    await button('Done').click();
    await expect(panel).toContainText('Marked as done.');
    await expect(panel).toContainText('Done this week: Follow up on “Lesson 2”');
    await expect(button('Not for me')).toHaveCount(0);
    expect(await width()).toBe(320);
    // A link for one post, and what people said when asked.
    await panel.getByText('Make a link for a post').click();
    await panel.getByLabel('Which post is it for?').fill('Lesson 2');
    await panel.getByLabel('Where will you share it?').selectOption('youtube');
    await panel.getByLabel('Your booking page, form or shop').fill('calendly.com/ada/first-call');
    await button('Make link').click();
    await expect(panel).toContainText(
      'https://calendly.com/ada/first-call?utm_source=youtube&utm_medium=post&utm_campaign=lesson-2',
    );
    expect(await width()).toBe(320);
    const before = 'https://calendly.com/ada/first-call?utm_campaign=Spring_Launch';
    await panel.getByText('Count a link you already shared').click();
    await panel.getByLabel('Which post is it in?').fill('Spring launch');
    await panel.getByLabel('Where did you share it?').selectOption('youtube');
    await panel.getByLabel('The whole link, as it is in the post').fill(before);
    await button('Count this link').click();
    await expect(panel).toContainText('We count “Spring_Launch” now.');
    const own = panel.locator('.link-rows .post', { hasText: 'Spring launch' });
    await expect(own).toContainText('your own link, added');
    await expect(own.getByLabel('Use this in the post')).toHaveValue(before);
    expect(await width()).toBe(320);
    await panel.getByText('Somebody told you how they found you').click();
    await button('Save answer').click();
    await expect(panel).toContainText('People told you they came from: A recommendation (1).');
    expect(await width()).toBe(320);
    const places = 'LinkedIn, Instagram, newsletters and other places';
    const upload = (name: string, data: Uint8Array | string) =>
      panel
        .getByLabel('Choose your export')
        .setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
    await panel.getByText(places).click();
    await upload(
      'Content.xlsx',
      sheet({
        'TOP POSTS': [
          ['Post URL', 'Post Publish Date', 'Impressions'],
          [
            'https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000001',
            ago(9).slice(0, 10),
            640,
          ],
        ],
      }),
    );
    await expect(panel).toContainText('LinkedIn analytics: 1 post');
    await expect(panel).toContainText('1 post without text in this file');
    expect(await width()).toBe(320);
    await button('Import 1 post').click();
    await expect(panel).toContainText('1 new post, 0 updated.');
    await expect(panel).toContainText('640 views');
    // Private numbers wait for the owner's tick, and a page can be withdrawn.
    await panel.getByText('Share your results').click();
    await expect(panel.getByLabel('YouTube', { exact: true })).toBeChecked();
    await expect(panel.getByLabel('LinkedIn (your private numbers)')).not.toBeChecked();
    await panel.getByLabel('Name on the page').fill('Ada Studio');
    await button('Preview first').click();
    await expect(page.locator('body')).toContainText('Only you can see this');
    expect(await width()).toBe(320);
    await page.getByRole('link', { name: 'Back to your workspace' }).click();
    await panel.getByText('Share your results').click();
    await button('Publish page').click();
    await expect(panel).toContainText('Page published.');
    expect(await width()).toBe(320);
    const address = (await panel.locator('a[href^="/p/"]').getAttribute('href'))!;
    const visitor = await browser.newContext();
    try {
      const seen = await visitor.newPage();
      await seen.goto(origin + address);
      await expect(seen.locator('h1')).toHaveText('Ada Studio');
      await expect(seen.locator('body')).toContainText('YouTube');
      await expect(seen.locator('body')).not.toContainText('LinkedIn');
      await button('Turn page off').click();
      await expect(panel).toContainText('The old link no longer works.');
      expect((await seen.goto(origin + address))!.status()).toBe(404);
    } finally {
      await visitor.close();
    }
    await panel.getByText(places).click();
    await upload(
      'letters.csv',
      'Betreff;Gesendet;Offen\nOktober;' + ago(12).slice(0, 10) + ';410\n',
    );
    await expect(panel).toContainText('We don’t know this file yet');
    const match = (name: string, value: string) =>
      panel.locator('.import-next select[name="' + name + '"]').selectOption(value);
    await match('platform', 'newsletter');
    await match('date', '1');
    await match('views', '2');
    expect(await width()).toBe(320);
    await button('Continue').click();
    await button('Import 1 post').click();
    await expect(panel).toContainText('410 views');
    await panel.getByText(places).click();
    await panel.getByText('Type in one post').click();
    await panel.getByLabel('Title or first line').fill('A post I typed in');
    await panel.getByLabel('Views or opens').fill('55');
    await button('Save post').click();
    await expect(panel).toContainText('Post saved.');
    await expect(panel).toContainText('A post I typed in');
    expect(await width()).toBe(320);
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      button('Download all posts (CSV)').click(),
    ]);
    expect(await readFile(await file.path(), 'utf8')).toContain('Letter about pricing');
    await button('Home').click();
    await expect(page.locator('#sharedRows')).toContainText('Lesson 2');
    await expect(page.locator('#visitLabel')).toBeHidden();
    await expect(page.locator('#growth')).toBeHidden();
    // Only pages with something for a creator, and no empty chart or table.
    for (const name of ['Weekly review', 'Trends', 'Acquisition', 'Portfolio'])
      await expect(button(name)).toHaveCount(0);
    await expect(page.locator('#recentWeeks')).toBeHidden();
    await expect(page.locator('#trend')).toBeHidden();
    expect(await width()).toBe(320);
    await page.getByRole('button', { name: '2 enquiries last week' }).click();
    await expect(page.locator('#outcomes')).toHaveText('2');
    await expect(page.locator('#recentWeeks')).toBeVisible();
    await expect(page.locator('#quickWeek')).toBeEmpty();
    // The link in the weekly email opens without signing in and saves with one tap.
    const { id } = db.prepare('SELECT id FROM owners').get() as { id: string };
    const phone = await browser.newContext({ viewport: { width: 320, height: 700 } });
    try {
      const note = await phone.newPage();
      await note.goto(origin + weekLink(users, id, lastWeek(new Date()).from, new Date()));
      await expect(note.locator('main')).toContainText('Saved: 2');
      await note.getByRole('button', { name: '4', exact: true }).click();
      await expect(note.locator('main')).toContainText('Saved: 4');
      await note.getByLabel('Another number').fill('12');
      await note.getByRole('button', { name: 'Save' }).click();
      await expect(note.locator('main')).toContainText('Saved: 12');
      expect(await note.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    } finally {
      await phone.close();
    }
    await page.reload();
    await expect(page.locator('#outcomes')).toHaveText('12');
    await page.goBack();
    await expect(panel).toContainText('Your posts');
    await page.reload();
    await expect(panel).toContainText('Your posts');
    expect(await width()).toBe(320);
    // Once a service is connected, the owner can check that it keeps the name.
    const tool = (action: string, value: unknown) =>
      page.evaluate(async (body) => {
        const { csrf } = await (await fetch('/account/me')).json();
        const response = await fetch('/account/tools', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Riscontro-Session': csrf },
          body,
        });
        return response.status;
      }, JSON.stringify({ action, value }));
    const typeform = { source: 'typeform', key: 'tfp_' + 'a'.repeat(40), form: 'AbCd12' };
    expect(await tool('key', typeform)).toBe(200);
    await button('Home').click();
    await button('Content').click();
    const made = panel.locator('.link-rows .post').first();
    await expect(made).toContainText('not tested');
    await made.getByText('Link', { exact: true }).click();
    const trial = await made.getByRole('link', { name: 'Open test link' }).getAttribute('href');
    await button('Look for my test').click();
    await expect(panel).toContainText('Typeform shows nothing new since yesterday.');
    expect(await width()).toBe(320);
    tests.push(new URL(trial!).searchParams.get('utm_campaign')!);
    await made.getByText('Link', { exact: true }).click();
    await button('Look for my test').click();
    await expect(panel).toContainText('Typeform returned the name of your test.');
    await expect(made).toContainText('tested');
    await expect(made).not.toContainText('not tested');
    await expect(panel).not.toContainText('add a hidden field'); // It is there already.
    await made.getByText('Link', { exact: true }).click();
    // “Done” was about this post, so the next one gets a link to the same address.
    const following = 'Make the link for your next post';
    await button('Home').click();
    await expect(page.locator('#adviceAnswers')).toContainText(following + ' under Content');
    await button('Content').click();
    await panel.getByText(following).click();
    const next = panel.locator('details', { hasText: following });
    await next.getByLabel('Which post is it for?').fill('Lesson 6');
    await expect(next.getByLabel('Where will you share it?')).toHaveValue('youtube');
    expect(await width()).toBe(320);
    await next.getByRole('button', { name: 'Make link' }).click();
    await expect(panel).toContainText(
      'https://calendly.com/ada/first-call?utm_source=youtube&utm_medium=post&utm_campaign=lesson-6',
    );
    await expect(panel.locator('.content-advice')).toContainText(
      'we compare “Lesson 6” with “Lesson 2”, when its link is a week old.',
    );
    await expect(panel.getByText(following)).toHaveCount(0);
    expect(await width()).toBe(320);
    // A downloaded file can credit the post too. Other names in it stay on this device.
    // Six weeks back, so no number that was typed in earlier is in the way.
    const sunday = new Date().getUTCDay() || 7;
    const sent: string[] = [];
    page.on('request', (request) => sent.push(request.postData() ?? ''));
    await button('Sources').click();
    await button('Import data').click();
    await page.getByText('Import past weeks', { exact: true }).click();
    await page.getByLabel('Choose a sales or booking file').setInputFiles({
      name: 'bookings.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        [
          'Booking ID,Created at,UTM Campaign',
          'B1,' + ago(sunday + 48).slice(0, 10) + ',lesson-2',
          'B2,' + ago(sunday + 42).slice(0, 10) + ',private-name',
        ].join('\n'),
      ),
    });
    await expect(page.getByLabel('Name of the link they used')).toHaveValue('2');
    expect(await width()).toBe(320);
    await button('Count weeks').click();
    await expect(page.getByText(/1 of them came through one of your links/)).toBeVisible();
    await button('Import ready weeks').click();
    await expect(page.getByText('1 week imported.')).toBeVisible();
    expect(sent.join()).toContain('lesson-2');
    expect(sent.join()).not.toMatch(/private-name|B1/);
    await button('Content').click();
    await expect(panel).toContainText('Imported files · 2 ');
    const video = panel.locator('.posts .post', { hasText: 'Lesson 2' });
    await expect(video).toContainText('1 enquiry through its link'); // Same name and platform.
    const carried = panel.locator('.link-rows .post', { hasText: 'Lesson 6' });
    await carried.getByText('Link', { exact: true }).click();
    await carried.getByLabel('Which post has this link?').selectOption({ index: 2 });
    await expect(panel).toContainText('Saved.');
    await expect(carried).toContainText('In “Lesson');
    expect(await width()).toBe(320);
    await panel.getByText('Send somebody a short review').click();
    await expect(panel.getByLabel('Your review')).toHaveValue(/“Lesson 2” \(YouTube\): 1/);
    expect(await width()).toBe(320);
    await button('Settings').click();
    await expect(page.getByLabel('Email my weekly review')).toBeChecked();
    await expect(page.getByLabel('Response wait in days')).toBeHidden();
    expect(await width()).toBe(320);
  } finally {
    server.closeAllConnections();
    server.close();
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});
