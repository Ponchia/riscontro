import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { addDays } from '../../src/time.js';

const token = 'synthetic-browser-test-token-not-a-real-secret';
const from = '2026-10-01';
const to = '2026-10-05';

test.beforeEach(async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Access token').fill(token);
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Signals, with context.' })).toBeVisible();
});

test('release reviews keep the selected dates, export the result and offer a private follow-up', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.getByRole('button', { name: 'Bronto UI', exact: true }).click();
  const panel = page.locator('.release-panel');
  await panel.getByText('Review a release', { exact: true }).press('Enter');
  const date = panel.getByLabel('Release date');
  const release = await date.inputValue();
  const original = page.url();
  const compare = panel.getByRole('button', { name: 'Compare periods' });
  await compare.click();
  const result = panel.getByRole('region', { name: 'Release comparison' });
  await expect(result).toContainText('4 of 4 daily counts comparable');
  await expect(result).toContainText('1,483 → 2,155');
  await expect(result.getByRole('link', { name: /After/ })).toHaveAttribute(
    'href',
    '/?view=portfolio&project=bronto-ui&from=' + addDays(release, 1) + '&to=' + addDays(release, 7),
  );
  const download = async (name: string) => {
    const pending = page.waitForEvent('download');
    await panel.getByRole('button', { name }).click();
    return readFile(await (await pending).path(), 'utf8');
  };
  const summary = await download('Download private summary');
  expect(summary).toContain('SYNTHETIC DEMO');
  expect(summary).toContain('Before 1,483 → After 2,155 downloads · +672');
  await panel.getByLabel('Days per side').selectOption('28');
  await expect(result).toHaveCount(0);
  await compare.click();
  await expect(result).toContainText('Check again on ' + addDays(release, 30));
  await expect(result).toContainText('Withheld');
  const calendar = await download('Download calendar file');
  expect(calendar).toContain('DTSTART;VALUE=DATE:' + addDays(release, 30).replaceAll('-', ''));
  expect(calendar).not.toMatch(
    /bronto|ui-repo|http:|https:|pageviews|downloads|organizer|attendee/i,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await date.fill(addDays(release, 1));
  await expect(result).toHaveCount(0);
  await page.route('**/release-review?**', (route) => route.fulfill({ status: 503, json: {} }), {
    times: 1,
  });
  await compare.click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await compare.click();
  await expect(result).toBeVisible();
  expect(page.url()).toBe(original);
});

test('a project review keeps its project and dates through reading, downloads and browser history', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/?view=portfolio&project=bronto-ui&from=${from}&to=${to}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bronto UI');
  const requests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/brief')) requests.push(request.url());
  });
  await page.getByRole('button', { name: 'Read project briefing', exact: true }).focus();
  await page.keyboard.press('Enter');
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Bronto UI · briefing');
  await expect(title).toBeFocused();
  await expect(page.locator('.brief-panel')).toHaveCount(1);
  await expect(page.locator('[data-view="brief"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('#mode')).toHaveText('SYNTHETIC DEMO');
  expect(new URL(page.url()).searchParams.get('project')).toBe('bronto-ui');
  expect(requests.map((request) => new URL(request).pathname)).toEqual([
    '/api/v1/projects/bronto-ui/brief',
  ]);
  const requested = new URL(requests[0]!);
  expect(requested.searchParams.get('from')).toBe(from);
  expect(requested.searchParams.get('to')).toBe(to);
  const markdown = page.getByRole('link', { name: 'Download Markdown briefing', exact: true });
  await expect(markdown).toHaveAttribute(
    'href',
    `/api/v1/projects/bronto-ui/brief?from=${from}&to=${to}&format=markdown`,
  );
  const download = page.waitForEvent('download');
  await markdown.click();
  expect((await download).suggestedFilename()).toBe('riscontro-bronto-ui-brief.md');
  await page.screenshot({ path: 'artifacts/pulse-project-briefing-1440.png', fullPage: true });

  await page.reload();
  await expect(title).toHaveText('Bronto UI · briefing');
  await expect(page.locator('.brief-panel')).toHaveCount(1);
  await expect(page.locator('#from')).toHaveValue(from);
  await expect(page.locator('#to')).toHaveValue(to);
  await page.getByRole('button', { name: '← Project report', exact: true }).click();
  await expect(title).toHaveText('Bronto UI');
  expect(new URL(page.url()).searchParams.get('from')).toBe(from);
  expect(new URL(page.url()).searchParams.get('to')).toBe(to);
  await page.goBack();
  await expect(title).toHaveText('Bronto UI · briefing');
  await page.goForward();
  await expect(title).toHaveText('Bronto UI');
  await page.goBack();
  await expect(title).toHaveText('Bronto UI · briefing');
  await page.getByRole('button', { name: 'All project briefings', exact: true }).click();
  await expect(title).toHaveText('What changed, and what did not.');
  await expect(page.locator('.brief-panel')).toHaveCount(4);
  expect(new URL(page.url()).searchParams.get('project')).toBeNull();
});

test('a narrow project briefing keeps its scope when the review period changes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`/?view=brief&project=bronto-ui&from=${from}&to=${to}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bronto UI · briefing');
  await page.getByRole('button', { name: '14 days', exact: true }).click();
  await expect(page.locator('#load-status')).toHaveText('Bronto UI · briefing loaded.');
  await expect(page.locator('.brief-panel')).toHaveCount(1);
  expect(new URL(page.url()).searchParams.get('project')).toBe('bronto-ui');
  await expect(page.getByRole('button', { name: '← Project report', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'All project briefings', exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)).toBe(
    false,
  );
  await page.screenshot({ path: 'artifacts/pulse-project-briefing-320.png', fullPage: true });
});

test('a failed project briefing stays scoped and can retry without substituting the portfolio', async ({
  page,
}) => {
  await page.route('**/api/v1/projects/bronto-ui/brief?**', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Synthetic briefing unavailable' } }),
    }),
  );
  await page.goto(`/?view=brief&project=bronto-ui&from=${from}&to=${to}`);
  await expect(page.getByRole('alert')).toContainText('Synthetic briefing unavailable');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Project briefing unavailable');
  await expect(page.locator('.brief-panel')).toHaveCount(0);
  await expect(page.locator('#download')).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Open project report', exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get('project')).toBe('bronto-ui');
  await page.unroute('**/api/v1/projects/bronto-ui/brief?**');
  await page.getByRole('button', { name: 'Refresh', exact: false }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bronto UI · briefing');
  await expect(page.locator('.brief-panel')).toHaveCount(1);
  await expect(page.locator('#download')).toBeEnabled();
  await expect(page.getByRole('alert')).toBeHidden();
});

test('a project briefing routes to unanswered questions without including the post details', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/?view=brief&project=bronto-annotations');
  const panel = page.locator('.brief-panel');
  await expect(panel).toContainText('DEV 1 · Stack Overflow 1');
  await expect(panel).toContainText('check for recent replies');
  await expect(panel).not.toContainText('#exampleannotations');
  const start = await page.locator('#from').inputValue();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const pending = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download Markdown briefing' }).click();
  const text = await readFile(await (await pending).path(), 'utf8');
  expect(text).toContain('Questions with no answers at last check · 1');
  expect(text).not.toContain('exampleannotations');
  await panel
    .getByRole('button', { name: 'Open discussions for Bronto Annotations' })
    .press('Enter');
  const discussions = page.getByRole('region', { name: 'Public discussions' });
  await expect(discussions).toBeFocused();
  await expect(discussions).toContainText('#exampleannotations');
  await expect(page.locator('#from')).toHaveValue(start);
});

test('discussion comparison shows overlapping releases, withheld evidence and safe original links', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const shortcut = page.getByRole('button', { name: 'Open discussions for Bronto UI' });
  await expect(shortcut).toContainText('Public discussions · 1');
  await expect(shortcut).toContainText('Release in the same period');
  await shortcut.press('Enter');
  const panel = page.getByRole('region', { name: 'Public discussions' });
  await expect(panel).toBeFocused();
  await page.goBack();
  await page.getByRole('button', { name: 'Owner review', exact: true }).click();
  const owner = page.locator('.owner-review-project').filter({ hasText: 'Bronto UI' });
  if (!(await owner.evaluate((element) => element.hasAttribute('open'))))
    await owner.locator('summary').first().click();
  await shortcut.click();
  await expect(panel).toBeFocused();
  await expect(panel).toContainText('#brontoui');
  await expect(panel.getByRole('link', { name: /Open original/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Compare activity' }).click();
  const result = panel.getByRole('region', { name: 'Discussion comparison' });
  await expect(result).toContainText('4 of 4 daily counts comparable');
  await expect(result).toContainText('also falls within this comparison');
  await expect(result).toContainText('Downloads and views both rose');
  await expect(result).toContainText('UTC post date');
  const pending = page.waitForEvent('download');
  await result.getByRole('button', { name: 'Download private summary' }).click();
  const summary = await readFile(await (await pending).path(), 'utf8');
  expect(summary).toContain('Private discussion review');
  expect(summary).not.toContain('#brontoui');
  await panel.getByLabel('Days before and after the post').selectOption('28');
  await expect(result).toHaveCount(0);
  await panel.getByRole('button', { name: 'Compare activity' }).click();
  await expect(result).toContainText('Withheld');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.route('**/api/v1/projects/bronto-ui/report?**', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.demo = false;
    const post = data.annotations.find((a: { kind: string }) => a.kind === 'note');
    post.url = 'https://news.ycombinator.com/item?id=123';
    data.annotations.push({ ...post, url: 'https://news.ycombinator.com.invalid/item?id=123' });
    data.annotations.push(
      { ...post, url: 'https://stackoverflow.com/questions/123', needsAnswer: true },
      { ...post, url: 'https://stackoverflow.com.invalid/questions/12', needsAnswer: true },
      { ...post, url: 'https://dev.to/demo/demo-article' },
      { ...post, url: 'https://dev.to/demo/demo-article?ref=unexpected' },
      { ...post, url: 'https://mastodon.social/@demo/123' },
      { ...post, url: 'https://mastodon.social.invalid/@demo/123' },
      { ...post, url: 'https://mastodon.social/@demo/123?unexpected' },
      {
        ...post,
        title: 'LinkedIn · Promotion · Comments 1 · Saved file',
        url: 'https://www.linkedin.com/feed/update/urn:li:activity:123/',
      },
      { ...post, url: 'https://www.linkedin.com.invalid/feed/update/urn:li:activity:123/' },
      { ...post, url: 'https://www.linkedin.com/feed/update/urn:li:activity:123/?tracking' },
    );
    await route.fulfill({ response, json: data });
  });
  await page.reload();
  const link = panel.locator('a[href^="https://news.ycombinator.com/"]');
  await expect(panel.getByRole('link', { name: /Open original/ })).toHaveCount(2);
  await panel.getByRole('button', { name: 'Show more discussions' }).click();
  await expect(panel.getByRole('link', { name: /Open original/ })).toHaveCount(4);
  await panel.getByRole('button', { name: 'Show more discussions' }).click();
  await expect(panel.getByRole('link', { name: /Open original/ })).toHaveCount(4);
  const linkedin = panel.locator('a[href^="https://www.linkedin.com/"]');
  await expect(linkedin).toHaveAttribute(
    'href',
    'https://www.linkedin.com/feed/update/urn:li:activity:123/',
  );
  await expect(linkedin).toHaveAttribute('referrerpolicy', 'no-referrer');
  await expect(panel.locator('a[href^="https://mastodon.social/"]')).toHaveAttribute(
    'href',
    'https://mastodon.social/@demo/123',
  );
  await expect(panel.getByRole('link', { name: /Check question/ })).toHaveAttribute(
    'href',
    'https://stackoverflow.com/questions/123',
  );
  await expect(panel.locator('a[href^="https://dev.to/"]')).toHaveAttribute(
    'href',
    'https://dev.to/demo/demo-article',
  );
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute('href', 'https://news.ycombinator.com/item?id=123');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
});

test('an owner can isolate unanswered questions and restore the discussion list at phone width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  const shortcut = page.getByRole('button', { name: 'Open discussions for Bronto Annotations' });
  await expect(shortcut).toContainText('Questions with no answers · 1');
  await shortcut.click();
  const panel = page.getByRole('region', { name: 'Public discussions' });
  await expect(panel.getByRole('article')).toHaveCount(2);
  await panel.getByRole('button', { name: 'Show unanswered only (1)' }).press('Enter');
  await expect(panel.getByRole('article')).toHaveCount(1);
  await expect(panel.getByRole('article')).toContainText('Stack Overflow');
  await expect(panel.getByRole('link')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Show all discussions' }).click();
  await expect(panel.getByRole('article')).toHaveCount(2);
  await expect(panel).toContainText('Reactions 19');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('discussion inbox filters across projects and opens the exact post without provider requests', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  const requests: string[] = [];
  page.on('request', (req) => requests.push(req.url()));
  await page.getByRole('button', { name: 'Discussions', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Matching posts' });
  await expect(panel.getByRole('article')).toHaveCount(3);
  expect(requests.some((r) => r.includes('/report?') || r.includes('/portfolio?'))).toBe(false);
  await page.getByRole('button', { name: /Unanswered 1/ }).click();
  await expect(panel.getByRole('article')).toHaveCount(1);
  await expect(panel).toContainText('Stack Overflow');
  await page.getByRole('button', { name: /All posts 3/ }).click();
  const controls = page.getByRole('form', { name: 'Discussion filters' });
  await controls.getByLabel('Source').selectOption('devto');
  await controls.getByRole('button', { name: 'Filter posts' }).click();
  await expect(panel.getByRole('article')).toHaveCount(1);
  await expect(panel).toContainText('DEV · #exampleannotations');
  const current = page.url();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export this page', exact: false }).click();
  const exported = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  expect(exported.items.length).toBe(1);
  expect(exported.selection.source).toBe('devto');
  await panel.getByRole('button', { name: 'Review in project' }).press('Enter');
  const trigger = page.locator('.inbox-selected').getByRole('button', { name: 'Compare activity' });
  await expect(trigger).toBeFocused();
  await trigger.press('Enter');
  await expect(
    page
      .getByRole('region', { name: 'Public discussions' })
      .getByRole('heading', { name: /Activity around .* · DEV/ }),
  ).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(current);
  await expect(controls.getByLabel('Source')).toHaveValue('devto');
  await page
    .getByRole('button', { name: /Promotions 0/i })
    .first()
    .click();
  await expect(panel).toContainText('No tracked matches');
  await controls.getByRole('button', { name: 'Clear filters' }).click();
  await expect(panel.getByRole('article')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(requests.every((r) => r.startsWith('http://127.0.0.1:4177/'))).toBe(true);
});

test('a public post draft strips tracking, stays local and exports reviewed posts at phone width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.getByRole('button', { name: 'Discussions', exact: true }).click();
  const open = page.getByText('Prepare posts for import');
  await open.press('Enter');
  const draft = page.getByRole('form', { name: 'Public post draft' });
  const project = draft.getByLabel('Project');
  await project.selectOption('bronto-ui');
  await draft.getByLabel('Resource').selectOption('ui-repo');
  const before = page.url();
  const requests: string[] = [];
  page.on('request', (req) => requests.push(req.url()));
  const link = draft.getByLabel('Public post link');
  const date = draft.getByLabel('Published (UTC)');
  const reviewed = draft.getByRole('checkbox');
  const add = draft.getByRole('button', { name: 'Add to draft' });
  const save = draft.getByRole('button', { name: 'Download posts JSON' });
  const url = 'https://www.linkedin.com/feed/update/urn:li:activity:7123456789123456789/';
  await link.fill(
    'https://www.linkedin.com.example.org/posts/slug-activity-7123456789123456789-abc',
  );
  await date.fill('2026-03-05');
  await reviewed.check();
  await add.click();
  await expect(draft.getByRole('status')).toContainText('Paste a LinkedIn');
  await link.fill(
    'https://www.linkedin.com/posts/private-author_text-activity-7123456789123456789-abc?private#data',
  );
  await expect(reviewed).not.toBeChecked();
  await draft.getByLabel('Type').selectOption('promotion');
  await draft.getByLabel('Comments').fill('0');
  await add.click();
  await expect(save).toBeHidden();
  await reviewed.check();
  await add.press('Enter');
  await expect(link).toBeFocused();
  await expect(reviewed).not.toBeChecked();
  await expect(project).toBeDisabled();
  await expect(draft.locator('code')).toHaveText(
    'node dist/cli.js mentions bronto-ui --resource ui-repo --source reviewed --input .riscontro/posts.json --db .riscontro/demo.db',
  );
  const checked = draft.getByLabel('Counts checked (UTC, optional)');
  await checked.fill('2026-03-04');
  await expect(draft.locator('code')).toContainText('Choose a valid date');
  await checked.fill('2026-03-06');
  await expect(draft.locator('code')).toContainText('--observed-on 2026-03-06');
  await link.fill(url);
  await date.fill('2026-03-05');
  await reviewed.check();
  await add.click();
  await expect(draft.getByRole('status')).toContainText('Already in this draft');
  await link.fill('https://linkedin.com/feed/update/urn:li:share:45/');
  await reviewed.check();
  await add.click();
  await expect(draft.getByRole('listitem')).toHaveCount(2);
  await expect(checked).toBeHidden();
  await expect(draft.locator('code')).not.toContainText('--observed-on');
  await draft.getByRole('button', { name: /Remove .*45$/ }).click();
  await open.click();
  await open.click();
  await expect(draft.getByRole('listitem')).toHaveCount(1);
  await expect(checked).toHaveValue('');
  await link.fill('https://x.com/private_user/status/123456789?ref=private');
  await draft.getByLabel('Replies').fill('12');
  await link.fill('https://old.reddit.com/r/demo/comments/abc123/private_slug/');
  await expect(draft.getByLabel('Replies')).toHaveCount(0);
  await expect(draft.getByLabel('Comments')).toHaveValue('');
  await link.fill('https://youtu.be/abcd1234_-Z?si=private');
  await draft.getByLabel('Views').fill('101');
  await date.fill('2026-03-06');
  await reviewed.check();
  await add.click();
  await expect(draft.getByRole('listitem')).toHaveCount(2);
  await expect(draft).toContainText('YouTube');
  await expect(checked).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const pending = page.waitForEvent('download');
  await save.click();
  const downloaded = await pending;
  expect(downloaded.suggestedFilename()).toBe('posts.json');
  expect(JSON.parse(await readFile(await downloaded.path(), 'utf8'))).toEqual([
    { visibility: 'PUBLIC', kind: 'promotion', date: '2026-03-05', url, comments: 0 },
    {
      visibility: 'PUBLIC',
      kind: 'mention',
      date: '2026-03-06',
      url: 'https://www.youtube.com/watch?v=abcd1234_-Z',
      views: 101,
    },
  ]);
  await expect(page).toHaveURL(before);
  expect(requests).toEqual([]);
  await draft.getByRole('button', { name: /Remove YouTube/ }).click();
  await draft.getByRole('button', { name: /Remove LinkedIn/ }).click();
  await expect(project).toBeEnabled();
  await expect(save).toBeHidden();
});

test('checking a saved promotion requires fresh counts and produces a scoped offline preview', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  const id = 'mention:bronto-ui:' + 'a'.repeat(64);
  const url = 'https://x.com/i/status/12345';
  await page.route('**/api/v1/discussions?**', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.demo = false;
    data.generatedAt = '2026-03-10T12:00:00Z';
    data.items = [
      {
        projectId: 'bronto-ui',
        resourceId: 'ui-repo',
        id,
        url,
        date: '2026-03-01',
        title: 'X · Promotion · Replies 0 · Likes 31 · Reviewed 2026-03-08',
        promotion: true,
        recheck: { earliest: '2026-03-09', counts: { Replies: 0, Likes: 31 } },
      },
    ];
    await route.fulfill({ response, json: data });
  });
  await page.getByRole('button', { name: 'Discussions', exact: true }).click();
  const toggle = page.getByRole('button', { name: 'Check counts' });
  await toggle.press('Enter');
  const form = page.getByRole('form', { name: 'Check saved post counts' });
  const replies = form.getByLabel('Replies');
  await expect(replies).toBeFocused();
  await expect(replies).toHaveValue('');
  const requests: string[] = [];
  page.on('request', (req) => requests.push(req.url()));
  const save = form.getByRole('button', { name: 'Download count update' });
  const day = form.getByLabel('Counts checked');
  await expect(day).toHaveValue('2026-03-10');
  await replies.fill('3');
  await form.getByRole('checkbox').check();
  await expect(save).toBeDisabled();
  await form.getByLabel('Likes').fill('29');
  await expect(form).toContainText('Saved 0 · +3');
  await expect(form).toContainText('Saved 31 · -2');
  await day.fill('2026-03-08');
  await expect(save).toBeDisabled();
  await day.fill('2026-03-09');
  await form.getByLabel('Views').fill('9999999999999999');
  await expect(save).toBeDisabled();
  await form.getByLabel('Views').fill('0');
  await toggle.click();
  await expect(form).toBeHidden();
  await toggle.click();
  await expect(replies).toHaveValue('3');
  const pending = page.waitForEvent('download');
  await save.click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe('post-aaaaaaaaaaaa-2026-03-09.json');
  expect(JSON.parse(await readFile(await file.path(), 'utf8'))).toEqual([
    {
      visibility: 'PUBLIC',
      url,
      date: '2026-03-01',
      kind: 'promotion',
      replies: 3,
      likes: 29,
      views: 0,
    },
  ]);
  await expect(form.locator('code')).toHaveText(
    'node dist/cli.js mentions bronto-ui --resource ui-repo --source reviewed --input .riscontro/' +
      file.suggestedFilename() +
      ' --observed-on 2026-03-09 --only ' +
      id,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await replies.fill('4');
  await expect(form.locator('code')).toBeHidden();
  expect(requests).toEqual([]);
});

test('watchlist builder plans shared queries without sending terms, and downloads a bounded draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 820 });
  const requests: string[] = [];
  page.on('request', (req) => requests.push(req.url()));
  await page.getByRole('button', { name: 'Discussions', exact: true }).click();
  const open = page.getByText('Build a search watchlist');
  await expect(open).toBeVisible();
  expect(requests.some((r) => r.includes('discussion-targets'))).toBe(false);
  await open.press('Enter');
  const draft = page.getByRole('form', { name: 'Public search watchlist' });
  const project = draft.getByLabel('Project');
  await project.selectOption('bronto-ui');
  const resource = draft.getByLabel('Resource');
  await resource.selectOption('ui-repo');
  const match = draft.getByLabel('Match');
  const add = draft.getByRole('button', { name: 'Add search' });
  const save = draft.getByRole('button', { name: 'Download watchlist' });
  await expect(draft).toContainText('github.com/example/ui');
  await expect(match).toHaveValue('0');
  requests.length = 0;
  await add.press('Enter');
  await expect(save).toBeDisabled();
  await add.click();
  await expect(draft.getByRole('status')).toContainText('Already planned');
  await resource.selectOption('pages');
  await expect(match.locator('option')).toHaveCount(5);
  await match.selectOption({ label: 'mastodon.social · hashtag' });
  const tag = draft.getByLabel('Tag', { exact: true });
  await tag.fill('#private');
  await add.click();
  await expect(draft.getByRole('status')).toContainText('Check the search term');
  await tag.fill('ExampleLib');
  await add.click();
  await project.selectOption('bronto-annotations');
  await resource.selectOption('annotations-repo');
  await tag.fill('examplelib');
  await add.click();
  await expect(draft.getByRole('status')).toContainText('shares an existing request');
  await expect(draft).toContainText('3 / 100 searches · 2 / 20 provider requests');
  const confirm = draft.getByRole('checkbox');
  await confirm.check();
  const pending = page.waitForEvent('download');
  await save.click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe('watch.json');
  expect(JSON.parse(await readFile(await file.path(), 'utf8'))).toEqual({
    maxRequests: 2,
    searches: [
      { project: 'bronto-ui', resource: 'ui-repo', source: 'hacker-news' },
      { project: 'bronto-ui', resource: 'pages', source: 'mastodon', tag: 'ExampleLib' },
      {
        project: 'bronto-annotations',
        resource: 'annotations-repo',
        source: 'mastodon',
        tag: 'examplelib',
      },
    ],
  });
  await expect(draft.locator('code')).toHaveText(
    'node dist/cli.js mentions-watch --input .riscontro/watch.json --db .riscontro/demo.db',
  );
  await draft.getByRole('button', { name: /Remove .*Hacker News/ }).click();
  await expect(save).toBeDisabled();
  await expect(draft).toContainText('2 / 100 searches · 1 / 20 provider requests');
  await match.selectOption({ label: 'Bluesky · account mention' });
  await draft.getByLabel('Bluesky DID').fill('did:plc:' + 'a'.repeat(24));
  await add.click();
  await expect(draft).toContainText('3 / 100 searches · 2 / 20 provider requests');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(requests).toEqual([]);
});

test('reopen a private watchlist without losing the saved budget or ignored posts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.getByRole('button', { name: 'Discussions', exact: true }).click();
  await page.getByText('Build a search watchlist').click();
  const draft = page.getByRole('form', { name: 'Public search watchlist' });
  const open = draft.getByLabel('Open an existing watch.json');
  await expect(open).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const requests: string[] = [];
  page.on('request', (req) => requests.push(req.url()));
  const saved = {
    maxRequests: 1,
    searches: [{ project: 'bronto-ui', resource: 'ui-repo', source: 'hacker-news' }],
    ignore: ['mention:bronto-ui:' + 'b'.repeat(64)],
  };
  const load = (data: unknown) =>
    open.setInputFiles({
      name: 'watch.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    });
  const message = draft.getByRole('status');
  await load({
    ...saved,
    searches: [...saved.searches, { ...saved.searches[0], source: 'bluesky', resource: 'pages' }],
    maxRequests: 2,
  });
  await expect(message).toContainText('Could not open');
  await expect(draft.getByRole('listitem')).toHaveCount(0);
  await load(saved);
  await expect(draft).toContainText('Ignored posts 1');
  await expect(draft.getByLabel('Provider request limit')).toHaveValue('1');
  await draft.getByRole('button', { name: /Remove .*Hacker News/ }).click();
  await expect(message).toContainText('has ignored posts');
  await draft.getByLabel('Project').selectOption('bronto-ui');
  await draft.getByLabel('Resource').selectOption('ui-repo');
  await draft.getByLabel('Match').selectOption({ label: 'DEV · tag' });
  await draft.getByLabel('Tag', { exact: true }).fill('javascript');
  const add = draft.getByText('Add search', { exact: true });
  await add.click();
  await expect(message).toContainText('limit is full');
  await draft.getByRole('checkbox').check();
  await draft.getByLabel('Provider request limit').selectOption('2');
  await expect(draft.getByRole('checkbox')).not.toBeChecked();
  await add.click();
  await draft.getByRole('button', { name: /Remove .*Hacker News/ }).click();
  await draft.getByRole('checkbox').check();
  const pending = page.waitForEvent('download');
  await draft.getByText('Download watchlist').click();
  expect(JSON.parse(await readFile(await (await pending).path(), 'utf8'))).toEqual({
    ...saved,
    maxRequests: 2,
    searches: [{ project: 'bronto-ui', resource: 'ui-repo', source: 'devto', tag: 'javascript' }],
  });
  expect(requests).toEqual([]);
});
