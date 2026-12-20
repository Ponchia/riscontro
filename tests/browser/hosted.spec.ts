import { test, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { accounts, Accounts, type Invitation } from '../../src/hosted/accounts.js';
import { HostedService } from '../../src/hosted/service.js';
import { HostedJobs } from '../../src/hosted/jobs.js';
import { listenForReports } from '../../src/server.js';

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
    async function login(email: string) {
      await page.getByLabel('Email address').fill(email);
      await button('Email me a code').click();
      await expect(page.getByLabel('Sign-in code')).toBeVisible();
      await page.getByLabel('Sign-in code').fill(code);
      await button('Open workspace').click();
      await expect(button('Business website')).toBeVisible();
    }
    await login(site);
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
    await button('Refresh status').click();
    await expect(page.locator('#sourceRows')).toContainText('Saved weeks are unchanged');
    await button('Disconnect search').click();
    await expect(button('Connect search')).toBeFocused();
    await expect(page.locator('#sourceRows')).toContainText('Off.');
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
    await page.getByText('Import past weeks', { exact: true }).click();
    await page
      .getByLabel('Choose a CSV')
      .setInputFiles({ name: 'weekly.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await button('Preview import').click();
    await expect(page.getByText('7 weeks ready')).toBeVisible();
    await expect(page.getByText(/Conflict · skipped/)).toBeVisible();
    await expect(page.locator('#outcomes')).toHaveText('0');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await button('Import ready weeks').click();
    await expect(page.getByText('7 weeks imported.')).toBeVisible();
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
    await page.getByLabel('Email my weekly review').check();
    await button('Save preferences').click();
    await expect(page.getByText('Preferences saved.')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Email my weekly review')).toBeChecked();
    await button('Import data').click();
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
    await button('Weekly review').click();
    await expect(page.locator('#activePanel')).toContainText('Netlify Forms');
    await expect(page.locator('#activePanel')).toContainText('Google Analytics 4');
    await expect(page.locator('#activePanel')).toContainText('1/7');
    await button('Trends').click();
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
    await button('Campaigns').click();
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
    await button('Import data').click();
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
    await button('Acquisition').click();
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
    await button('Portfolio').click();
    await expect(tools).toContainText('Google Business Profile · call clicks · office');
    await button('Preferences').click();
    await page.getByLabel('Weekly website summary language').selectOption('it');
    await button('Save report options').click();
    await expect(page.locator('.work-brief')).toContainText('Prenotazioni');
    await expect(page.locator('.acquisition-notice')).toContainText(
      'Campagna · workshop · Sessioni',
    );
    await button('Confronta i risultati').click();
    await expect(tools.locator('.highlight-placement')).toBeFocused();
    await expect(tools.locator('.highlight-placement')).toContainText('42 → 56');
    await button('Spazi di lavoro').click();
    await page.getByText('Add a website or project', { exact: true }).click();
    await page.getByLabel('New hostname').fill('second.example');
    await button('Add workspace').click();
    await expect(page.getByRole('heading', { name: 'second.example' })).toBeVisible();
    await button('Portfolio').click();
    await expect(tools.locator('.portfolio-card')).toHaveCount(2);
    await expect(tools).toContainText('Weekly check-in · bookings');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await button('Open practice.example').click();
    await expect(page.getByRole('heading', { name: 'practice.example' })).toBeVisible();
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
    await button('Import data').click();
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
    await button('Trends').click();
    await tools
      .getByRole('combobox', { name: 'Measure', exact: true })
      .selectOption('npm/downloads/archive');
    await expect(tools.locator('.week-plot')).toContainText('1/7 days · Partial');
    await expect(tools).toContainText('Incomplete comparison');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await button('Connections').click();
    await page.getByLabel('Exact package version').fill('1.2.3');
    await button('Track package version').click();
    await expect(page.locator('#activePanel')).toContainText('Due now.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await expect(page.locator('#connections')).toBeHidden();
    await page.getByRole('link', { name: /Open dashboard/ }).click();
    await expect(page.getByRole('button', { name: 'Sample library', exact: true })).toBeVisible();
    await expect(page.getByText('practice.example')).toHaveCount(0);
    await page.getByRole('link', { name: 'My workspace' }).click();
    await expect(page.getByRole('heading', { name: 'Your project workspace' })).toBeVisible();
  } finally {
    server.closeAllConnections();
    server.close();
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});
