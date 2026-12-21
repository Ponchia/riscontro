import { contentRows, contentTemplate } from './content-csv.js';

const metricNames = {
  views: 'views',
  likes: 'likes',
  comments: 'comments',
  shares: 'shares',
  clicks: 'clicks',
};
const shortDate = (value) =>
  new Date(value + 'T12:00Z').toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  });
const amount = (value) => value.toLocaleString();
const times = (value) => value.toFixed(1).replace(/\.0$/, '') + '×';
let period = 90,
  filter = '',
  order = 'newest';

export function postLine(el, post, platforms) {
  const row = el('article', '', 'post');
  const main = el('div', '', 'post-main');
  let name;
  if (post.url) {
    name = el('a', post.title);
    name.href = post.url;
    name.target = '_blank';
    name.rel = 'noopener noreferrer';
  } else name = el('strong', post.title);
  main.append(
    name,
    el(
      'small',
      [post.label, shortDate(post.published), post.format, post.topic && '#' + post.topic]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  const result = el('div', '', 'post-result');
  const metric = platforms.find((p) => p.platform === post.platform)?.metric;
  if (post.multiple != null) {
    const badge = el('b', times(post.multiple), post.multiple >= 1.2 ? 'up' : '');
    badge.title = 'Compared with your usual ' + metric + ' on ' + post.label;
    result.append(badge);
  } else if (!post.settled) result.append(el('span', 'Too early', 'early'));
  const figures = Object.keys(metricNames)
    .filter((key) => post.counts[key] !== undefined)
    .map((key) => amount(post.counts[key]) + ' ' + metricNames[key]);
  result.append(el('small', figures.join(' · ') || 'No counts'));
  row.append(main, result);
  return row;
}
export function standouts(el, parent, report, limit = 3) {
  if (!report.best.length) {
    parent.append(el('p', report.suggestion.detail, 'hint'));
    return;
  }
  for (const post of report.best.slice(0, limit))
    parent.append(postLine(el, post, report.platforms));
}

export function contentPanel(
  parent,
  { api, el, hint, box, field, button, form, download, run, changed },
) {
  const area = el('div', '', 'content-area');
  parent.append(area);
  let message = '';
  async function refresh(note = '') {
    message = note;
    const report = await api('content', { days: period });
    if (area.isConnected) draw(report);
  }
  async function act(action, value, note) {
    const result = await api(action, value);
    changed();
    await refresh(typeof note === 'function' ? note(result) : note);
  }
  const outcome = ({ checked }, label) =>
    !checked
      ? label + ' added. The first check runs today.'
      : checked.status === 'failed'
        ? label + ' added, but the check failed. ' + checked.message
        : checked.posts
          ? label + ': ' + checked.posts + ' posts found.'
          : label + ' added. It has no public posts yet.';

  function draw(report) {
    area.replaceChildren();
    if (message) {
      const note = el('p', message, 'info');
      note.setAttribute('role', 'status');
      area.append(note);
    }
    const empty = !report.posts.length;
    const advice = el('article', '', 'content-advice');
    advice.append(el('strong', report.suggestion.title), el('p', report.suggestion.detail));
    area.append(advice);
    if (empty) {
      accounts(report, true);
      manual(report, false);
      return;
    }
    const controls = el('div', '', 'content-controls');
    area.append(controls);
    const span = field(
      controls,
      'Published in',
      'period',
      [
        ['30', 'Last 30 days'],
        ['90', 'Last 90 days'],
        ['365', 'Last 12 months'],
      ],
      String(period),
    );
    span.onchange = () => {
      period = Number(span.value);
      run(() => refresh());
    };
    if (report.best.length) {
      area.append(el('h3', 'What did better than usual'));
      standouts(el, area, report, 5);
    }
    if (report.patterns.length) {
      area.append(el('h3', 'What tends to work'));
      const list = el('div', '', 'patterns');
      for (const p of report.patterns.slice(0, 8)) {
        const line = el('div', '', 'pattern');
        const meter = el('progress');
        meter.max = Math.max(...report.patterns.map((x) => x.multiple), 1);
        meter.value = p.multiple;
        meter.setAttribute('aria-hidden', 'true');
        line.append(
          el('span', (p.kind === 'topic' ? '#' : '') + p.name),
          meter,
          el('b', times(p.multiple)),
          el('small', p.posts + ' posts'),
        );
        list.append(line);
      }
      area.append(list);
    }
    if (report.platforms.some((p) => p.usual !== null))
      area.append(
        hint(
          'Your usual result: ' +
            report.platforms
              .filter((p) => p.usual !== null)
              .map((p) => amount(Math.round(p.usual)) + ' ' + p.metric + ' on ' + p.label)
              .join(' · ') +
            '. This is the median of posts at least seven days old. Each platform is compared only with itself.',
        ),
      );
    posts(report);
    accounts(report, false);
    manual(report, false);
  }
  function posts(report) {
    const heading = el('div', '', 'growthHeading');
    heading.append(el('h3', 'Your posts'));
    area.append(heading);
    const controls = el('div', '', 'split');
    area.append(controls);
    const list = el('div', '', 'posts');
    if (filter && !report.platforms.some((p) => p.platform === filter)) filter = '';
    const which = field(
      controls,
      'Platform',
      'platform',
      [['', 'All platforms'], ...report.platforms.map((p) => [p.platform, p.label])],
      filter,
    );
    const sort = field(
      controls,
      'Order',
      'order',
      [
        ['newest', 'Newest first'],
        ['best', 'Best first'],
      ],
      order,
    );
    let shown = 15;
    function fill() {
      list.replaceChildren();
      const rows = report.posts.filter((p) => !filter || p.platform === filter);
      if (order === 'best') rows.sort((a, b) => (b.multiple ?? -1) - (a.multiple ?? -1));
      for (const post of rows.slice(0, shown)) {
        const row = postLine(el, post, report.platforms);
        const edit = box(row, 'Edit');
        edit.className = 'post-edit';
        const topic = form(edit, 'Save topic', (v) =>
          act('content-topic', { id: post.id, topic: v.topic }, 'Topic saved.'),
        );
        field(topic.f, 'Topic', 'topic', 'text', post.topic, true).maxLength = 60;
        topic.end();
        button(edit, 'Remove from library', () =>
          act(
            'content-remove',
            post.id,
            'Post removed from your library. The original is unchanged.',
          ),
        );
        list.append(row);
      }
      if (rows.length > shown)
        button(list, 'Show more', () => {
          shown += 30;
          fill();
        });
    }
    which.onchange = () => {
      filter = which.value;
      fill();
    };
    sort.onchange = () => {
      order = sort.value;
      fill();
    };
    fill();
    area.append(list);
    if (report.omitted) area.append(hint(report.omitted + ' older posts are not listed.'));
  }
  function accounts(report, open) {
    const section = box(area, 'Where you publish (' + report.accounts.length + ')');
    section.className = 'content-section';
    section.open = open || !report.accounts.length;
    for (const account of report.accounts) {
      const row = el('div', '', 'metric-row');
      row.append(
        el('strong', account.label + ' · ' + account.handle),
        el(
          'small',
          account.issue && account.issue !== 'retry'
            ? account.issue
            : account.checked
              ? 'Checked ' + new Date(account.checked).toLocaleString()
              : 'First check is waiting',
        ),
      );
      const { platform, handle } = account;
      button(row, 'Check now', () =>
        act('content-check', { platform, handle }, (r) => outcome(r, account.label)),
      );
      button(row, 'Remove ' + account.label, () =>
        act(
          'content-unfollow',
          { platform, handle },
          account.label + ' removed. Saved posts stay in your library.',
        ),
      );
      section.append(row);
    }
    const add = form(section, 'Add account', (v) =>
      act('content-follow', { platform: v.platform, handle: v.handle }, (r) =>
        outcome(r, report.available.find((p) => p.id === v.platform).label),
      ),
    );
    accountFields(add.f, report.available, { el, hint, field });
    add.end();
    section.append(
      hint('We read public posts once a day. No password is needed and nothing is ever posted.'),
    );
  }
  function manual(report, open) {
    const section = box(area, 'LinkedIn, Instagram, newsletters and other places');
    section.className = 'content-section';
    section.open = open;
    section.append(
      hint(
        'These platforms don’t share your numbers publicly. Type them in or import a CSV. Importing a post again updates its counts.',
      ),
    );
    const one = form(section, 'Save post', async (v) => {
      const row = { date: v.date, platform: v.platform, title: v.title };
      for (const key of ['url', 'topic']) if (v[key].trim()) row[key] = v[key].trim();
      for (const key of Object.keys(metricNames)) if (v[key] !== '') row[key] = Number(v[key]);
      await act('content-import', [row], (r) => (r.added ? 'Post saved.' : 'Post updated.'));
    });
    const fields = el('div', '', 'split');
    one.f.append(fields);
    field(fields, 'Platform', 'platform', Object.entries(report.manual));
    field(fields, 'Published', 'date', 'date', report.window.to).max = report.window.to;
    field(fields, 'Title or first line', 'title').maxLength = 400;
    field(fields, 'Link (optional)', 'url', 'url', '', true);
    field(fields, 'Topic (optional)', 'topic', 'text', '', true).maxLength = 60;
    const numbers = el('div', '', 'counts');
    for (const [key, label] of [
      ['views', 'Views or opens'],
      ['likes', 'Likes'],
      ['comments', 'Comments'],
      ['shares', 'Shares'],
      ['clicks', 'Clicks'],
    ]) {
      const input = field(numbers, label, key, 'number', '', true);
      input.min = 0;
      input.inputMode = 'numeric';
    }
    one.f.append(numbers);
    one.end();
    const file = form(section, 'Import posts', async () => {
      const chosen = picker.files[0];
      if (chosen.size > 98304) throw Error('Choose a CSV up to 96 KiB.');
      const rows = contentRows(await chosen.text());
      await act('content-import', rows, (r) => r.added + ' new posts, ' + r.updated + ' updated.');
    });
    const picker = field(file.f, 'CSV file', 'posts', 'file');
    picker.accept = '.csv,text/csv';
    file.end();
    button(section, 'Get the CSV template', () =>
      download('posts.csv', contentTemplate, 'text/csv'),
    );
  }
  area.append(hint('Reading your library…'));
  run(() => refresh());
}
export function accountFields(target, available, { el, hint, field }, optional = false) {
  const fields = el('div', '', 'split');
  target.append(fields);
  const platform = field(
    fields,
    'Where do you publish?',
    'platform',
    available.map((p) => [p.id, p.label]),
  );
  const handle = field(fields, 'Your account', 'handle', 'text', '', optional);
  handle.maxLength = 300;
  handle.autocapitalize = 'off';
  handle.spellcheck = false;
  const note = hint('');
  target.append(note);
  const update = () => {
    const p = available.find((entry) => entry.id === platform.value);
    handle.placeholder = p.example;
    note.textContent =
      p.handle +
      '. ' +
      (p.id === 'youtube'
        ? 'On your channel page open More, then Share channel and Copy channel ID. '
        : '') +
      (p.counts.length
        ? 'Includes ' + p.counts.join(', ') + '.'
        : p.label + ' shares titles and dates, not counts. Add counts by CSV.');
  };
  platform.onchange = update;
  update();
}
