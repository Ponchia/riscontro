import { test, expect } from '@playwright/test';

const token = 'synthetic-browser-test-token-not-a-real-secret';

for (const width of [320, 1440])
  test('evidence demo explains independent website analytics at ' + width, async ({ page }) => {
    const otherOrigins: string[] = [];
    page.on('request', (request) => {
      if (!request.url().startsWith('http://127.0.0.1:4178')) otherOrigins.push(request.url());
    });
    await page.setViewportSize({ width, height: 920 });
    await page.goto('/login');
    await page.getByLabel('Access token').fill(token);
    await page.getByRole('button', { name: 'Open workspace' }).click();
    await expect(page.locator('#mode')).toContainText('SYNTHETIC DEMO');
    await expect(page.locator('.project-card')).toHaveCount(4);
    await page.getByRole('button', { name: 'Sense6', exact: true }).click();
    const panel = page.locator('.website-policy-panel');
    await expect(panel).toContainText('sense6.example.org');
    await expect(panel).toContainText('Preferred source: sense6-rum');
    await expect(panel).toContainText('Google Search Console');
    await expect(panel).toContainText('Bing Webmaster Tools');
    await expect(panel).toContainText('Demonstration has no Bing account credential.');
    await expect(panel).toContainText('Data controller: pending');
    await expect(panel).toContainText('provider-defined pageviews');
    await expect(panel).toContainText('plausible · sense6-plausible');
    await expect(panel).toContainText('umami · sense6-umami');
    await expect(panel).toContainText('Compared with the preferred source');
    await expect(panel).toContainText('The sources report different calendar timezones.');
    await expect(panel).toContainText('No comparable difference');
    await expect(panel).toContainText('side by side');
    await expect(panel).toContainText('of preferred');
    await expect(panel).toContainText('Source values are never summed or silently substituted.');
    await expect(
      page.getByText('Independent adoption and the human/automation split are not measured'),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Compare website sources' })).toBeVisible();
    const latestBucket = page
      .locator('.metric-card')
      .filter({ has: page.locator('.resource', { hasText: 'sense6-plausible' }) })
      .locator('.metric-hint')
      .filter({ hasText: 'Latest source bucket' });
    await expect(latestBucket).toContainText(/Latest source bucket \d{4}-\d{2}-\d{2}/);
    await expect(latestBucket).toContainText(' · Europe/Madrid · not a period total');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width + 1,
    );
    await page.goto('/?view=brief&project=bronto-ui');
    const sources = page.getByRole('region', { name: 'Social referrals' });
    await expect(sources).toContainText('LinkedIn · GitHub top-ten views 7');
    await expect(sources).toContainText('No tracked posts in report');
    await expect(sources).toContainText('Bluesky · GitHub top-ten views 4');
    await expect(sources).toContainText('Tracked posts in report · 1');
    await expect(sources.getByRole('link')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width + 1,
    );
    await page.goto('/?view=discussions&project=bronto-ui');
    await page.getByText('Prepare LinkedIn posts for import').press('Enter');
    const form = page.getByRole('form', { name: 'LinkedIn draft' });
    await form.getByLabel('Resource').selectOption('ui-repo');
    await form
      .getByLabel('Public post link')
      .fill('https://www.linkedin.com/feed/update/urn:li:activity:12345/');
    await form.getByLabel('Published (UTC)').fill('2026-03-05');
    await form.getByRole('checkbox').check();
    await form.getByRole('button', { name: 'Add to draft' }).click();
    await expect(form.locator('code')).toContainText(
      'mentions bronto-ui --resource ui-repo --source linkedin --input .riscontro/linkedin.json --db .riscontro/demo-evidence.db',
    );
    expect(otherOrigins).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(
      false,
    );
  });
