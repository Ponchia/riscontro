import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { parseConfig } from '../../src/config.js';
import { campaignRecord } from '../../src/growth-records.js';

test('an owner on a phone can set up public peers, read impact evidence and prepare a private campaign', async ({
  page,
}) => {
  const external: string[] = [];
  page.on('request', (req) => {
    if (!req.url().startsWith('http://127.0.0.1:4177/')) external.push(req.resourceType());
  });
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/login');
  await page.getByLabel('Access token').fill('synthetic-browser-test-token-not-a-real-secret');
  await page.getByRole('button', { name: 'Open workspace' }).click();
  const width = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
  await page.getByText('Set up a new workspace').click();
  const setup = page.getByRole('form', { name: 'Project setup' });
  await setup.getByLabel('Project ID').fill('mine');
  await setup.getByLabel('GitHub repository').first().fill('https://github.com/example/library');
  await setup.getByLabel('npm package').first().fill('demo-library');
  await setup.getByText('Add a Plausible website').click();
  await setup.getByLabel('Website domain').fill('example.org');
  await setup.getByText('Add a public competitor').click();
  await setup.getByLabel('GitHub repository').last().fill('example/library');
  await setup.getByRole('button', { name: 'Review setup' }).click();
  await expect(setup.getByRole('status')).toContainText('different source');
  await setup.getByLabel('GitHub repository').last().fill('example/peer');
  await setup.getByRole('button', { name: 'Review setup' }).click();
  const download = async (label: string) => {
    const waiting = page.waitForEvent('download');
    await page.getByRole('button', { name: label }).click();
    const file = await waiting;
    return JSON.parse(await readFile(await file.path(), 'utf8'));
  };
  const config = parseConfig(await download('Download starter configuration'));
  expect(config.projects.map((p) => p.id)).toEqual(['mine', 'competitor']);
  expect(config.resources.length).toBe(4);
  await width();
  await page.getByRole('button', { name: 'Bronto UI', exact: true }).click();
  await page.getByText('Impact timeline', { exact: true }).press('Enter');
  const panel = page.locator('.growth-entry');
  await expect(panel.locator('.impact-day')).toHaveCount(30);
  await panel.getByLabel('Daily series').selectOption({ label: 'Package downloads · ui-package' });
  await panel.getByRole('checkbox').check();
  await expect(panel.locator('.impact-chart')).toContainText('release');
  await expect(panel.locator('.impact-chart')).toContainText('campaign start');
  await width();
  const show = async (name: string) => panel.getByRole('button', { name, exact: true }).click();
  await show('Engagement');
  await expect(panel).toContainText('Replies 6 (+4)');
  await show('Campaigns');
  await panel
    .getByLabel('Compare campaigns by')
    .selectOption({ label: 'Package downloads · ui-package' });
  await expect(panel).toContainText('+658');
  await panel.getByLabel('Campaign ID').fill('updates');
  await panel.getByLabel('Name', { exact: true }).fill('Update');
  await panel.getByLabel('Channel').fill('Community');
  await panel.getByLabel('Start date').fill('2026-03-01');
  await panel.getByLabel('End date').fill('2026-03-07');
  const campaign = campaignRecord(await download('Download campaign'));
  expect(campaign.id).toBe('updates');
  await expect(panel).toContainText('campaign bronto-ui');
  await width();
  await show('Benchmarks');
  await panel.getByLabel('Compare with').selectOption('bronto-annotations');
  await expect(panel).toContainText('Yours 90');
  await expect(panel).toContainText('peer 45');
  await width();
  await show('Alerts');
  await expect(panel).toContainText('previous seven-day median');
  await expect(panel).toContainText('monitor --archive');
  const output = await download('Download impact JSON');
  expect(output.history[0].readings).toHaveLength(3);
  expect(output.comparison.rows[0].gap).toBe(45);
  expect(external).toEqual([]);
  await width();
});
