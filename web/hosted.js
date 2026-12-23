import { readWeeks } from './weekly-csv.js';
import { countFile, nameColumn, openFile, period } from './sales-file.js';
import { workspace, openPage } from './workspace.js';
import {
  accountFields,
  adviceAnswers,
  adviceNotes,
  adviceOutcome,
  followText,
  standouts,
} from './content.js';

const $ = (id) => document.getElementById(id);
const show = (id, visible) => {
  $(id).hidden = !visible;
};
const text = (id, value) => {
  $(id).textContent = value;
};
const field = (form, name) => $(form).elements.namedItem(name);
const fmt = (n) => (n == null ? '—' : n.toLocaleString());
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 0 });
const date = (value) =>
  new Date(value + 'T12:00Z').toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const named = (s) => s[0].toUpperCase() + s.slice(1);
let model, email;
async function request(path, data) {
  const response = await fetch(
    '/account/' + path,
    data
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Riscontro-Session': model.csrf || '' },
          body: JSON.stringify(data),
        }
      : {},
  );
  let result;
  try {
    result = await response.json();
  } catch {
    // A write may have reached the server before a proxy replaced the response.
    const advice = data ? 'Check your workspace before trying again.' : 'Nothing was changed.';
    throw Error(`The server returned an unreadable answer (${response.status}). ${advice}`);
  }
  if (!response.ok) throw Error(result.error || 'Please sign in again.');
  return result;
}
async function run(fn, form) {
  show('problem', false);
  text('status', '');
  const button = form?.querySelector('button');
  if (button) button.disabled = true;
  try {
    await fn();
  } catch (e) {
    text('problem', e.message || 'Try again.');
    show('problem', true);
    $('problem').scrollIntoView({ block: 'nearest' });
  } finally {
    if (button) button.disabled = false;
  }
}
function listen(id, fn) {
  const form = $(id);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    run(() => fn(data), form);
  });
}
listen('request', async (data) => {
  await request('code', data);
  email = data.email;
  text(
    'status',
    'If eligible, you’ll receive a code by email. It expires in ten minutes. Wait one minute before requesting another.',
  );
  show('request', false);
  show('verify', true);
  field('verify', 'code').focus();
});
$('again').onclick = () => {
  show('request', true);
  show('verify', false);
  text('status', '');
  $('verify').reset();
  field('request', 'email').focus();
};
listen('verify', async (data) => {
  await request('verify', { email, code: data.code.trim() });
  location.replace('/account');
});
const setupChoices = { creator: 'creatorChoice', website: 'siteChoice', project: 'codeChoice' };
function choose(kind) {
  for (const [key, id] of Object.entries(setupChoices)) {
    show(key, key === kind);
    $(id).setAttribute('aria-pressed', String(key === kind));
  }
}
for (const [key, id] of Object.entries(setupChoices)) $(id).onclick = () => choose(key);
function setupField(target, label, name, type, value, optional) {
  const wrap = item('label', label);
  const input = item(Array.isArray(type) ? 'select' : 'input', '');
  input.name = name;
  if (Array.isArray(type)) for (const [v, t] of type) input.append(new Option(t, v));
  input.required = !optional;
  wrap.append(input);
  target.append(wrap);
  return input;
}
const styled = (tag, value = '', style = '') => {
  const node = item(tag, value);
  node.className = style;
  return node;
};
function source() {
  const auto = field('website', 'automatic').checked;
  const site = field('website', 'host');
  site.readOnly = auto;
  if (auto) site.value = model.availableSite;
  text(
    'sourceInfo',
    auto
      ? 'Cloudflare supplies daily traffic totals, pages and referral sites. Add your own weekly business results.'
      : 'Enter visits and results once a week. No tracking script or analytics account needed.',
  );
}
field('website', 'automatic').onchange = source;
for (const kind of ['creator', 'website', 'project'])
  listen(kind, async (data) => {
    if (kind === 'creator') {
      const { name, goal, platform, handle, weekly } = data;
      const account = handle.trim() ? { platform, handle: handle.trim() } : undefined;
      await request('setup', { kind, name: name.trim(), goal, accounts: account ? [account] : [] });
      await load();
      if (weekly) await request('preferences', { weekly: true, alerts: false, paused: false });
      const [saved] = account
        ? (await request('tools', { action: 'content', value: { days: 90 } })).accounts
        : [];
      // A failed first read is shown beside the account. The workspace already exists.
      if (saved)
        await request('tools', {
          action: 'content-check',
          value: { platform: saved.platform, handle: saved.handle },
        });
      await load();
      openPage('content');
      return;
    }
    if (kind === 'website') {
      data.automatic = !!data.automatic;
      data.host = data.host
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/$/, '');
    } else {
      for (const key in data) data[key] = data[key].trim();
      data.github = data.github.replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '');
      data.pypi = data.pypi.toLowerCase().replace(/[_.-]+/g, '-');
    }
    await request('setup', { kind, ...data });
    await load();
  });
const discoveryFields = ['impressions', 'clicks', 'listing_clicks'];
const discoveryLabels = ['Search impressions', 'Search clicks', 'Listing clicks'];
function selectWeek() {
  const w = model.review.weeks.find((item) => item.from === $('weeks').value);
  const manual = model.source === 'manual';
  field('checkin', 'visits').value = manual ? (w.visits ?? '') : '';
  field('checkin', 'outcomes').value = w.outcomes ?? '';
  field('checkin', 'action').value = w.action ?? '';
  discoveryFields.forEach((key, i) => {
    field('checkin', key).value = w.discovery?.[i] ?? '';
  });
  text(
    'saveWeek',
    w.action ||
      w.discovery?.some((v) => v != null) ||
      w.outcomes !== null ||
      (manual && w.visits !== null)
      ? 'Update week'
      : 'Save week',
  );
}
$('weeks').onchange = selectWeek;
listen('checkin', async (data) => {
  const read = (value) => (value ? Number(value) : null);
  const week = model.review.weeks.find((w) => w.from === data.from);
  await request('checkin', {
    expected: { ...week, visits: model.source === 'manual' ? week.visits : null },
    from: data.from,
    visits: read(data.visits),
    outcomes: read(data.outcomes),
    discovery: discoveryFields.map((k) => read(data[k])),
    action: data.action || null,
  });
  await load('Week saved. Your comparison is up to date.');
});
listen('preferences', async (data) => {
  await request('preferences', {
    weekly: !!data.weekly,
    alerts: !!data.alerts,
    paused: !!data.paused,
  });
  await load('Preferences saved.');
});
$('refresh').onclick = () => run(() => load('Status updated.'));
listen('landing', async ({ channel, path }) => {
  await request('landing', { channel, path: path.trim(), remove: false });
  $('landing').reset();
  $('addLanding').open = false;
  await load('Page added.');
  $('landingTitle').focus();
});
function landingPages(pages) {
  const rows = $('landingRows');
  rows.replaceChildren();
  show('addLanding', pages.length < 3);
  for (const { path, channel, latest, earlier } of pages) {
    const row = item('article', '');
    row.className = 'tracked';
    const title = item('div', '');
    title.className = 'growthHeading';
    const remove = item('button', 'Stop tracking page');
    remove.type = 'button';
    remove.className = 'link';
    remove.setAttribute('aria-label', 'Stop tracking page for ' + channel);
    remove.onclick = () =>
      run(async () => {
        await request('landing', { channel, path, remove: true });
        await load('Page removed from this comparison. Your analytics history is unchanged.');
        $('landingTitle').focus();
      }, row);
    title.append(item('strong', channel), remove);
    row.append(title, item('code', path));
    const figures = item('div', '');
    figures.className = 'pageFigures';
    for (const [label, week] of [
      ['Previous week', earlier],
      ['Last week', latest],
    ]) {
      const cell = item('div', '');
      cell.append(
        item('span', label),
        item('strong', week.days ? fmt(week.views) : '—'),
        item('small', week.days ? week.days + ' of 7 days reported' : 'No usable readings'),
      );
      figures.append(cell);
    }
    const delta = latest.views - earlier.views;
    row.append(
      figures,
      item(
        'p',
        earlier.days !== 7 || latest.days !== 7
          ? 'Only reported days are shown. We need two complete weeks to compare pageviews.'
          : delta === 0
            ? 'Pageviews held steady.'
            : fmt(Math.abs(delta)) +
              (delta > 0 ? ' more' : ' fewer') +
              ' pageview' +
              (Math.abs(delta) === 1 ? '' : 's') +
              ' last week.',
      ),
    );
    rows.append(row);
  }
}
$('openContent').onclick = () => openPage('content');
$('manageDiscovery').onclick = (event) => {
  event.preventDefault();
  openPage('connections');
  $('connectionsTitle').focus();
};
$('checkDiscovery').onclick = () => run(() => load('Connection status updated.'));
function connections() {
  const rows = $('sourceRows');
  rows.replaceChildren();
  show('connections', !!model.discovery?.length);
  show('manageDiscovery', !!model.discovery?.length);
  for (const entry of model.discovery ?? []) {
    const { source, enabled, available, issue, lastWeek, checked, conflicts } = entry;
    const name = 'Google Search Console';
    const row = item('article', '');
    row.className = 'tracked';
    const title = item('div', '');
    title.className = 'growthHeading';
    title.append(item('strong', name));
    if (available || enabled) {
      const button = item('button', (enabled ? 'Disconnect ' : 'Connect ') + 'search');
      button.type = 'button';
      button.id = 'toggle-' + source;
      if (enabled) button.className = 'link';
      button.onclick = () =>
        run(async () => {
          await request('discovery', { source, enabled: !enabled });
          await load(
            name + (enabled ? ' disconnected. Saved weeks are unchanged.' : ' connected.'),
          );
          ($(button.id) ?? $('connectionsTitle')).focus();
        }, row);
      title.append(button);
    }
    const detail = item(
      'p',
      'Web search impressions and clicks for https://' + model.host + '/ by Pacific date.',
    );
    detail.className = 'hint';
    const status = !available
      ? 'Unavailable. Ask your operator to check the original connection.'
      : !enabled
        ? 'Off. You can still add weekly counts yourself.'
        : model.paused
          ? 'Paused with your other background checks.'
          : issue
            ? 'Couldn’t complete the last check. Saved weeks are unchanged. We’ll retry automatically.'
            : !checked
              ? 'Waiting for the first check. Refresh status in a few minutes.'
              : !lastWeek
                ? 'No full week yet. We need seven daily readings for each week.'
                : lastWeek === model.review?.window.from
                  ? 'Last week has all seven readings.'
                  : 'Latest complete week started ' +
                    date(lastWeek) +
                    '. Newer days may still be missing.';
    row.append(title, detail, item('p', status));
    if (checked && enabled && available) {
      const note = item(
        'p',
        'Last checked ' +
          new Date(checked).toLocaleString() +
          '.' +
          (!issue && conflicts
            ? ' Kept your saved totals for ' +
              conflicts +
              (conflicts === 1 ? ' week' : ' weeks') +
              ' with different readings.'
            : ''),
      );
      note.className = 'hint';
      row.append(note);
    }
    rows.append(row);
  }
}
function item(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}
function openDiscovery(from) {
  $('weeks').value = from;
  selectWeek();
  $('discoveryFields').open = true;
  field('checkin', 'impressions').focus();
}
function actionButton(label, payload, message) {
  const button = item('button', label);
  button.type = 'button';
  button.onclick = () =>
    run(async () => {
      button.disabled = true;
      try {
        await request('action', payload);
        await load(message);
        $('growthTitle').focus();
      } finally {
        button.disabled = false;
      }
    });
  return button;
}
/** The one number we cannot read ourselves, asked where it is missing. */
function quickWeek(week) {
  const area = $('quickWeek');
  area.replaceChildren();
  const asked = model.kind === 'creator' && week.outcomes === null;
  show('outcomes', !asked);
  show('outcomesChange', !asked);
  if (!asked) return;
  area.append(styled('p', 'How many last week, from ' + date(week.from) + '?'));
  const row = styled('div', '', 'quick-numbers');
  for (let n = 0; n <= 5; n++) {
    const choice = item('button', String(n));
    choice.type = 'button';
    choice.setAttribute('aria-label', n + ' ' + model.goal + ' last week');
    choice.onclick = () =>
      run(async () => {
        await request('checkin', {
          expected: week,
          from: week.from,
          visits: week.visits,
          outcomes: n,
          discovery: week.discovery ?? [null, null, null],
          action: week.action || null,
        });
        await load('Week saved.');
      }, row);
    row.append(choice);
  }
  const more = styled('button', 'Another number', 'link');
  more.type = 'button';
  more.onclick = () => {
    $('weeks').value = week.from;
    selectWeek();
    field('checkin', 'outcomes').focus();
  };
  area.append(row, more);
}
function renderActions(r) {
  const [current, prior] = r.weeks;
  const { choices, check } = r;
  const first = choices[0];
  text('adviceLabel', check ? 'Change in review' : 'One thing to try');
  text(
    'suggestion',
    check
      ? check.report
      : first && first.measure !== 'outcomes'
        ? first.title + '. ' + first.detail
        : r.suggestion,
  );
  const answers = $('adviceAnswers');
  answers.replaceChildren();
  if (model.kind === 'creator') {
    adviceAnswers(styled, answers, r.content.suggestion, (value) =>
      run(async () => {
        await request('tools', { action: 'content-advice', value });
        await load(adviceNotes[value.answer]);
      }),
    );
    const { adviceResult, followUp, next } = r.content;
    if (followUp) answers.append(styled('p', followText(followUp, model.goal), 'hint'));
    else if (adviceResult) answers.append(styled('p', adviceOutcome(adviceResult), 'hint'));
    if (next)
      answers.append(
        styled(
          'p',
          'Make the link for your next post under Content. Then you can compare it with “' +
            next.label +
            '”.',
          'hint',
        ),
      );
  }
  $('editDiscovery').onclick = () => openDiscovery(current.from);
  const stats = $('discoveryStats');
  stats.replaceChildren();
  discoveryLabels.forEach((name, i) => {
    const latest = current.discovery?.[i],
      before = prior.discovery?.[i];
    if (latest == null && before == null) return;
    const stat = item('div', '');
    stat.append(
      item('span', name),
      item('strong', fmt(latest)),
      item('small', before == null ? 'No prior reading' : 'Previously ' + fmt(before)),
    );
    stats.append(stat);
  });
  const steps = $('steps');
  steps.replaceChildren();
  show('savedChanges', r.results.length > 0);
  $('actionHistory').replaceChildren();
  for (const entry of r.results) {
    const row = item('article', '');
    row.className = 'tracked';
    row.append(item('h3', entry.title));
    if (entry.path) row.append(item('code', entry.path));
    row.append(
      item('p', 'Change recorded ' + date(entry.started)),
      item('strong', entry.label + ' · ' + fmt(entry.before) + ' → ' + fmt(entry.after)),
      item('p', 'Weeks starting ' + date(entry.baseline) + ' and ' + date(entry.review)),
    );
    $('actionHistory').append(row);
  }
  if (check) {
    const section = item('article', '');
    section.className = 'tracked';
    section.append(item('p', 'Recorded ' + date(check.started)), item('h3', check.title));
    if (check.path) section.append(item('code', check.path));
    section.append(
      item('p', check.instruction),
      item(
        'strong',
        check.label +
          ' · ' +
          fmt(check.before) +
          (check.status === 'ready' ? ' → ' + fmt(check.value) : ' before the change'),
      ),
      item('p', 'Baseline week starting ' + date(check.baseline)),
      item('p', 'Review week · ' + date(check.window.from) + ' – ' + date(check.window.to)),
    );
    if (check.status === 'missing' && !check.path) {
      const add = item('button', 'Add missing total');
      add.type = 'button';
      add.onclick = () => {
        if (check.measure !== 'outcomes') return openDiscovery(check.review);
        $('weeks').value = check.review;
        selectWeek();
        field('checkin', 'outcomes').focus();
      };
      section.append(add);
    }
    if (check.status === 'ready')
      section.append(
        actionButton(
          'Save result',
          { finish: check.id, expected: check.value },
          'Result saved under Past results.',
        ),
      );
    const close = actionButton(
      'Stop tracking',
      { clear: check.id },
      'Tracking closed. Your weekly totals are unchanged.',
    );
    close.className = 'link';
    section.append(close);
    steps.append(section);
    text(
      'growthNote',
      'The week of the change is excluded. Other changes may have affected the result. Stopping removes the reminder and keeps your weekly totals.',
    );
    return;
  }
  if (!choices.length) {
    text(
      'growthNote',
      stats.childElementCount
        ? 'No change crossed a suggestion threshold. Check that both weeks have readings from the same source.'
        : 'Enter two weeks of search or local listing totals to compare discovery. You can also import daily search rows below.',
    );
    return;
  }
  choices.forEach((step, i) => {
    const section = item('details', '');
    section.open = i === 0;
    const heading = item('summary', step.title);
    section.append(heading);
    if (step.path) section.append(item('code', step.path));
    section.append(
      item('p', step.detail),
      item('p', step.instruction),
      actionButton(
        'I made this change',
        { track: step.key },
        'Change recorded. We’ll compare the next full week.',
      ),
    );
    steps.append(section);
  });
  text(
    'growthNote',
    'These are suggestions to investigate. After making one change yourself, record it to compare the next full week. Riscontro never edits your website or listing.',
  );
}
function business(r, manual) {
  const [current, prior] = r.weeks;
  const goal = named(model.goal);
  for (const id of ['goal', 'goalColumn', 'goalLabel']) text(id, goal);
  for (const key of ['visits', 'outcomes']) {
    const a = current[key],
      b = prior[key];
    text(key, fmt(a));
    const change =
      a === null
        ? 'No complete reading'
        : b === null
          ? 'No previous week to compare'
          : a === b
            ? 'Same as the previous week'
            : fmt(Math.abs(a - b)) + (a > b ? ' more' : ' fewer') + ' than the previous week';
    text(key + 'Change', change);
  }
  quickWeek(r.weeks[0]);
  renderActions(r);
  show('followup', !!r.followup);
  text('followup', r.followup ?? '');
  $('action').replaceChildren(
    new Option('No change recorded', ''),
    ...r.actions.map((a) => new Option(a, a)),
  );
  const creator = model.kind === 'creator';
  text('visitsTag', creator ? 'Published' : 'Visits');
  if (creator) {
    const { published, before } = r.content;
    text('visits', fmt(published));
    text(
      'visitsChange',
      published === before
        ? 'Same as the previous week'
        : fmt(Math.abs(published - before)) +
            (published > before ? ' more' : ' fewer') +
            ' than the previous week',
    );
  }
  show('growth', !creator);
  // An empty chart and an empty table explain nothing to somebody who just started.
  const known = r.weeks.filter((w) => w.outcomes !== null).length;
  show('trend', !creator || known >= 4 || r.trend.target !== null);
  show('recentWeeks', !creator || known > 0);
  show('discoveryFields', !creator);
  show('visitsColumn', !creator);
  // With nothing to list, the suggestion above already says what to do.
  show('shared', !!r.content && (!creator || r.content.best.length > 0 || !!r.content.rhythm));
  $('sharedRows').replaceChildren();
  if (r.content) standouts(styled, $('sharedRows'), r.content, model.goal);
  if (r.content?.rhythm) {
    const { published, quiet } = r.content.rhythm;
    $('sharedRows').append(
      styled(
        'p',
        'You typically had ' +
          fmt(published.typical) +
          ' ' +
          model.goal +
          ' in weeks with a new post (' +
          published.weeks +
          ' weeks) and ' +
          fmt(quiet.typical) +
          ' in weeks without one (' +
          quiet.weeks +
          '). Other things may explain the difference.',
        'hint',
      ),
    );
  }
  text(
    'basis',
    creator
      ? 'You supply the ' +
          model.goal +
          '. More posts and more ' +
          model.goal +
          ' in the same week do not prove that one led to the other.'
      : (manual
          ? 'Your weekly totals.'
          : 'Visits from complete, unsampled Cloudflare weeks. You supply the ' +
            model.goal +
            '.') +
          ' Visits can repeat. The two counts do not show which visits led to ' +
          model.goal +
          '.',
  );
  show('visitLabel', manual && !creator);
  $('weeks').replaceChildren();
  for (const w of r.weeks) $('weeks').add(new Option(date(w.from), w.from));
  renderHistory();
  selectWeek();
  renderTrend(r, goal);
  text(
    'importHint',
    'Only checked totals, dates and selected changes leave this tab. The file stays on this device. ' +
      (manual
        ? ''
        : 'Cloudflare supplies visits automatically. Imported visit counts are ignored.'),
  );
  resetPreview();
  $('breakdowns').replaceChildren();
  for (const [title, entries] of [
    ['Pages people viewed', r.pages],
    ['Sites that sent traffic', r.referrers],
  ]) {
    if (!entries.length) continue;
    const section = document.createElement('section');
    section.className = 'card';
    section.append(item('h2', title), item('p', 'Recorded pageviews · unsampled rows only'));
    for (const entry of entries) {
      const line = document.createElement('div');
      line.className = 'row';
      line.append(item('span', entry.name), item('strong', fmt(entry.value)));
      section.append(line);
    }
    $('breakdowns').append(section);
  }
}
const visibleWeeks = () => {
  const weeks = model.review.weeks.slice(0, Number($('historyLength').value));
  if (model.kind !== 'creator') return weeks;
  // Weeks before the first number were never counted. Gaps after it stay visible.
  return weeks.slice(0, weeks.findLastIndex((w) => w.outcomes !== null) + 1);
};
$('historyLength').onchange = renderHistory;
function renderHistory() {
  const weeks = visibleWeeks();
  $('history').replaceChildren();
  function amount(w, key) {
    const cell = item('td', fmt(w[key]));
    if (w[key] !== null) {
      const bar = document.createElement('progress');
      bar.setAttribute('aria-hidden', 'true');
      bar.max = Math.max(1, ...weeks.map((week) => week[key] ?? 0));
      bar.value = w[key];
      cell.append(bar);
    }
    return cell;
  }
  for (const w of weeks) {
    const row = document.createElement('tr');
    const label = item('td', date(w.from));
    if (w.action) label.append(item('small', w.action));
    row.append(
      label,
      ...(model.kind === 'creator' ? [] : [amount(w, 'visits')]),
      amount(w, 'outcomes'),
    );
    $('history').append(row);
  }
}
function downloadRows(data, filename) {
  const url = URL.createObjectURL(
    new Blob([data.map((row) => row.join(',')).join('\r\n')], { type: 'text/csv' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('exportWeeks').onclick = () =>
  downloadRows(
    [
      ['week_start', 'visits', model.goal, 'change', ...discoveryFields],
      ...visibleWeeks().map((w) => [
        w.from,
        w.visits,
        w.outcomes,
        w.action,
        ...(w.discovery ?? [null, null, null]),
      ]),
    ],
    'riscontro-weeks.csv',
  );
function template(daily) {
  const header = [
    daily ? 'date' : 'week_start',
    ...(model.source === 'manual' ? ['visits'] : []),
    model.goal,
    ...(daily ? [] : ['change']),
    ...discoveryFields,
  ];
  const rows = [header];
  for (const w of model.review.weeks) {
    for (let i = 0; i < (daily ? 7 : 1); i++) {
      const day = new Date(Date.parse(w.from + 'T00:00Z') + i * 86400000)
        .toISOString()
        .slice(0, 10);
      rows.push([day, ...Array(header.length - 1).fill('')]);
    }
  }
  downloadRows(rows, daily ? 'daily-template.csv' : 'weekly-template.csv');
}
$('template').onclick = () => template(false);
$('daily').onclick = () => template(true);
function renderTrend(r, goal) {
  const { trend: t, weeks } = r;
  text(
    'trendDates',
    date(weeks[3].from) + ' – ' + date(r.window.to) + ' compared with the previous four weeks.',
  );
  $('trendRows').replaceChildren();
  for (const [name, key] of [
    ...(model.kind === 'creator' ? [] : [['Visits', 'visits']]),
    [goal, 'outcomes'],
  ]) {
    const metric = t[key];
    const line = item('div', '');
    line.className = 'metric';
    const note =
      metric.change === null
        ? 'A comparison needs eight complete weeks.'
        : metric.change === 0
          ? 'Same total in both periods'
          : (metric.change > 0 ? 'Up ' : 'Down ') +
            fmt(Math.abs(metric.change)) +
            ' from ' +
            fmt(metric.previous);
    line.append(item('strong', name), item('b', fmt(metric.recent)), item('span', note));
    const bars = item('div', '');
    bars.className = 'bars';
    const recent = weeks.slice(0, 8).reverse();
    const max = Math.max(
      1,
      ...recent.map((w) => w[key] ?? 0),
      key === 'outcomes' ? (t.target ?? 0) : 0,
    );
    for (const w of recent) {
      const label = date(w.from) + ' · ' + (w[key] === null ? 'No reading' : fmt(w[key]));
      const bar = item('button', w[key] >= 1000 ? compact.format(w[key]) : fmt(w[key]));
      bar.type = 'button';
      bar.title = label;
      bar.setAttribute('aria-label', name + ' · ' + label + ' · Edit week');
      bar.onclick = () => {
        $('weeks').value = w.from;
        selectWeek();
        $('weeks').focus();
      };
      if (w[key] !== null) {
        const meter = document.createElement('progress');
        meter.max = max;
        meter.value = w[key];
        meter.setAttribute('aria-hidden', 'true');
        bar.append(meter);
      }
      bars.append(bar);
    }
    line.append(bars);
    $('trendRows').append(line);
  }
  show('lookBack', !!t.longer);
  text('lookBack', t.longer ?? '');
  text('targetLabel', goal + ' per week');
  field('targetForm', 'target').value = t.target ?? '';
  show('removeTarget', t.target !== null);
  let hits = '';
  if (t.target !== null && t.recorded) {
    hits = ' You met this target in ' + t.hit + ' of the last 4 weeks.';
    if (t.recorded < 4)
      hits =
        ' Last four weeks · ' +
        t.recorded +
        ' recorded, ' +
        t.hit +
        ' on target, ' +
        (4 - t.recorded) +
        ' missing.';
  }
  text(
    'targetSummary',
    t.target === null ? 'Choose a number you would like to reach each week.' : t.pace + hits,
  );
}
async function setTarget(target) {
  await request('target', { target });
  await load(target === null ? 'Target removed.' : 'Weekly target saved.');
}
listen('targetForm', (data) => setTarget(Number(data.target)));
$('removeTarget').onclick = () => run(() => setTarget(null));
let pending, pendingLinks;
function resetPreview() {
  pending = undefined;
  pendingLinks = undefined;
  show('preview', false);
  $('previewRows').replaceChildren();
}
$('csv').onchange = resetPreview;
$('cancelWeeks').onclick = () => {
  $('upload').reset();
  resetSales();
  resetPreview();
};
listen('upload', async () => {
  resetPreview();
  const file = $('csv').files[0];
  if (file.size > 65536) throw Error('Choose a CSV of at most 64 KiB.');
  const { weeks, notes } = readWeeks(await file.text(), model);
  await previewWeeks(weeks, notes, () => file === $('csv').files[0]);
});
async function previewWeeks(weeks, notes, current, links) {
  const preview = await request('weeks', { weeks });
  if (!current()) return;
  pending = { weeks, confirm: preview.fingerprint };
  if (links) {
    // A week that keeps its saved number must not get the names from this file.
    const kept = new Set(
      preview.changes.filter((c) => c.status === 'conflict').map((c) => c.incoming.from),
    );
    pendingLinks = { ...links, weeks: links.weeks.filter((week) => !kept.has(week.from)) };
  }
  const conflicts = preview.changes.filter((c) => c.status === 'conflict').length;
  text('previewTitle', preview.count + (preview.count === 1 ? ' week ready' : ' weeks ready'));
  text(
    'importNotes',
    [
      'Saved numbers will be kept. A conflicting week is skipped in full.',
      ...(conflicts ? ['Conflicting weeks · ' + conflicts + '.'] : []),
      ...notes,
    ].join(' '),
  );
  const descriptions = {
    add: 'New week',
    fill: 'Fill blanks',
    unchanged: 'Already saved',
    conflict: 'Conflict · skipped',
  };
  const values = (w) =>
    [
      w.visits === null ? null : fmt(w.visits) + ' visits',
      w.outcomes === null ? null : fmt(w.outcomes) + ' ' + model.goal,
      w.action,
      ...(w.discovery ?? []).map((v, i) =>
        v === null ? null : fmt(v) + ' ' + discoveryLabels[i].toLowerCase(),
      ),
    ]
      .filter(Boolean)
      .join(' · ');
  for (const { incoming, prior, merged, status } of preview.changes) {
    const line = item('div', '');
    line.className = 'previewRow ' + status;
    line.append(item('strong', date(incoming.from) + ' · ' + descriptions[status]));
    if (status === 'conflict') {
      line.append(
        item('span', 'Saved · ' + values(prior)),
        item('span', 'File · ' + values(incoming)),
      );
    } else line.append(item('span', values(merged)));
    $('previewRows').append(line);
  }
  show('applyWeeks', preview.count > 0);
  show('preview', true);
  $('previewTitle').focus();
}
let sales;
function resetSales() {
  sales = undefined;
  $('sales').value = '';
  $('salesChoices').replaceChildren();
  show('salesChoices', false);
}
$('sales').onchange = () =>
  run(async () => {
    const file = $('sales').files[0];
    resetPreview();
    $('salesChoices').replaceChildren();
    show('salesChoices', false);
    if (!file) return;
    if (file.size > 8388608) throw Error('Choose a file of at most 8 MiB.');
    const table = await openFile(new Uint8Array(await file.arrayBuffer()));
    const { names, services } = await request('tools', { action: 'content-names' });
    if (file !== $('sales').files[0]) return;
    sales = { ...table, tags: new Set(names), services };
    salesForm(sales);
  });
/** Shows what we understood. Nothing is counted until the owner agrees. */
function salesForm(table) {
  const { headers, dates, id, groups, body, tags, services } = table;
  const form = $('salesChoices');
  const pick = (title, name, options, value) => {
    const line = item('label', title);
    const select = document.createElement('select');
    select.name = name;
    for (const [key, words] of options) select.add(new Option(words, key));
    select.value = String(value);
    line.append(select);
    form.append(line);
    return select;
  };
  const columns = headers.map((name, i) => [i, name || 'Column ' + (i + 1)]);
  form.append(item('p', fmt(body.length) + ' rows found. Check how to count them.'));
  const day = pick(
    'Date of the sale or booking',
    'date',
    dates.map((i) => [i, headers[i]]),
    dates[0],
  );
  pick('Count each number once', 'id', [[-1, 'No, every row counts'], ...columns], id);
  if (tags.size) {
    pick(
      'Name of the link they used',
      'name',
      [[-1, 'Not in this file'], ...columns],
      nameColumn(table, tags),
    );
    if (services.length)
      form.append(
        item(
          'p',
          'On days when we also read links from ' +
            services.join(' and ') +
            ', posts are credited from there only. This way nothing counts twice.',
        ),
      );
  }
  for (const { i, name, values } of groups) {
    const group = document.createElement('fieldset');
    group.append(item('legend', 'Count these · ' + name));
    for (const { value, count, keep } of values) {
      const line = document.createElement('label');
      line.className = 'toggle';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = keep;
      box.dataset.column = i;
      box.value = value;
      line.append(box, ' ' + (value || 'Blank') + ' · ' + fmt(count));
      group.append(line);
    }
    form.append(group);
  }
  const edge = (title, name) => {
    const line = item('label', title);
    const input = document.createElement('input');
    input.type = 'date';
    input.name = name;
    input.required = true;
    line.append(input);
    form.append(line);
    return input;
  };
  const from = edge('The file is complete from', 'from'),
    to = edge('The file is complete through', 'to');
  const cover = () =>
    run(async () => {
      const found = period(sales, Number(day.value));
      from.value = found.from ?? '';
      to.value = found.to ?? '';
    });
  day.onchange = cover;
  form.append(
    item('p', 'A week without rows inside these dates counts as zero. Widen them if you are sure.'),
    item('button', 'Count weeks'),
  );
  form.oninput = resetPreview;
  show('salesChoices', true);
  cover();
}
listen('salesChoices', async ({ date: column, id, name = -1, from, to }) => {
  const table = sales;
  const left = [...$('salesChoices').querySelectorAll('[data-column]')]
    .filter((box) => !box.checked)
    .map((box) => ({ i: Number(box.dataset.column), value: box.value }));
  const { weeks, notes, total, links } = countFile(
    table,
    { date: Number(column), id: Number(id), name: Number(name), tags: table.tags, left, from, to },
    new Set(model.review.weeks.map((w) => w.from)),
  );
  await previewWeeks(
    weeks,
    [
      fmt(total) +
        ' ' +
        model.goal +
        ' in ' +
        weeks.length +
        (weeks.length === 1 ? ' complete week.' : ' complete weeks.'),
      ...notes,
    ],
    () => sales === table,
    links,
  );
});
$('applyWeeks').onclick = () =>
  run(async () => {
    if (!pending) return;
    const data = pending,
      links = pendingLinks;
    resetPreview();
    const { count } = await request('weeks', data);
    if (links) await request('totals', { action: 'content-names-save', value: links });
    $('upload').reset();
    resetSales();
    await load(count + (count === 1 ? ' week imported.' : ' weeks imported.'));
    $('status').scrollIntoView({ block: 'nearest' });
  });
async function load(message = '', resume) {
  model = await request('me');
  const {
    signedIn,
    kind,
    availableSite,
    host,
    review: r,
    state,
    checked,
    source: provider,
  } = model;
  show('access', !signedIn);
  show('signout', signedIn);
  show('setup', signedIn && !kind);
  show('home', !!kind);
  show('sharedArea', signedIn && !kind);
  if (model.signup)
    text(
      'welcome',
      'Enter your email to create an account or sign in. Registration is subject to available places.',
    );
  text('status', message);
  if (!signedIn) {
    show('request', true);
    show('verify', false);
    return;
  }
  if (location.pathname === '/account/google-return') {
    const data = new URLSearchParams(location.search);
    history.replaceState(null, '', '/account');
    if (!data.has('code')) return load('Google connection cancelled.');
    try {
      const result = await request('tools', {
        action: 'consent',
        value: { code: data.get('code'), state: data.get('state') },
      });
      if (result.analytics) {
        await load('Google Analytics connected. Choose the property for this website.');
        openPage('connections');
        return;
      }
      return load(
        'Google access verified. Preview search totals under Connections and choose Connect search to start daily imports.',
      );
    } catch {
      return load(
        'Google connection failed. Check access to the exact HTTPS property and try again.',
      );
    }
  }
  workspace(model, request, load, run, resume);
  if (!kind) {
    show('automaticLabel', !!availableSite);
    if (!$('firstAccount').childElementCount)
      accountFields(
        $('firstAccount'),
        model.platforms,
        { el: styled, hint: (t) => styled('p', t, 'hint'), field: setupField },
        true,
        model.youtubeHandles,
      );
    if (availableSite) choose('website');
    field('website', 'automatic').checked = !!availableSite;
    text('connectedSite', 'Connect Cloudflare for ' + availableSite);
    source();
    return;
  }
  const weekly = kind !== 'project',
    manual = provider === 'manual';
  text('heading', host ?? model.portal.project?.name ?? 'Your project workspace');
  text(
    'period',
    r
      ? date(r.window.from) + ' – ' + date(r.window.to) + ' · UTC'
      : 'Review unavailable. Ask the workspace operator to check the source connection.',
  );
  connections();
  show('landingPanel', provider === 'cloudflare' && !!r);
  landingPages(r?.landings ?? []);
  show('business', weekly && !!r);
  show('imports', weekly && !!r);
  show('collection', !manual && !!r);
  show('alertLabel', !manual);
  if (weekly && r) business(r, manual);
  const status = {
    queued: 'Your first check is queued. It usually starts within a minute.',
    collecting: 'Collecting your sources one at a time.',
    waiting: 'Waiting for the next available provider check.',
    retry: 'One source needs another check. Previous results are retained.',
    mail: 'Email delivery failed. Another attempt is scheduled.',
    current: 'Collection is up to date.',
  };
  text(
    'progress',
    (model.paused ? 'Background checks are paused.' : status[state]) +
      (checked ? ' Last checked ' + new Date(checked).toLocaleString() + '.' : ''),
  );
  $('signals').replaceChildren();
  if (!weekly && r) for (const line of r.lines) $('signals').append(item('p', line));
  for (const signal of r?.alerts.slice(0, 3) ?? [])
    $('signals').append(item('p', signal.summary + '. ' + signal.action));
  for (const key of ['weekly', 'alerts', 'paused']) field('preferences', key).checked = model[key];
  show('pilotNote', !!model.pilot);
  text(
    'recipient',
    'Reports go only to ' +
      model.email +
      '. You can turn them off here at any time.' +
      (manual && state === 'mail' ? ' Email delivery failed. We will retry.' : ''),
  );
}
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
run(() => load());
