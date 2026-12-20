import { test, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { accounts, Accounts } from '../../src/hosted/accounts.js';
import { HostedService } from '../../src/hosted/service.js';
import { listenForReports } from '../../src/server.js';

test('invited business and project owners onboard from a phone without a CLI or a provider key', async ({
  page,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'hosted-browser-'));
  const db = await accounts(root);
  const site = 'practice@example.org',
    project = 'library@example.org';
  let code = '';
  const users = new Accounts(
    db,
    new Map([
      [site, undefined],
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
    await page.getByLabel('Website visits').fill('67');
    await page.getByLabel('Bookings', { exact: true }).fill('0');
    await button('Save week').click();
    await expect(page.getByText(/On a phone, start/)).toBeVisible();
    await expect(page.locator('#outcomes')).toHaveText('0');
    await page.getByLabel('Email my weekly review').check();
    await button('Save preferences').click();
    await expect(page.getByText('Preferences saved.')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Email my weekly review')).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await button('Sign out').click();
    await login(project);
    await button('Open-source project').click();
    await page.getByLabel('Project name').fill('Sample library');
    await page.getByLabel('npm package').fill('sample-library');
    await button('Create project workspace').click();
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
