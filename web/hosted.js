const $ = (id) => document.getElementById(id);
const show = (id, visible) => {
  $(id).hidden = !visible;
};
const text = (id, value) => {
  $(id).textContent = value;
};
const field = (form, name) => $(form).elements.namedItem(name);
const fmt = (n) => (n == null ? '—' : n.toLocaleString());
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
  const result = await response.json();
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
    'If invited, you’ll receive a code by email. It expires in ten minutes. Wait one minute before requesting another.',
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
};
listen('verify', async (data) => {
  await request('verify', { email, code: data.code.trim() });
  location.replace('/account');
});
function choose(site) {
  show('website', site);
  show('project', !site);
  $('siteChoice').setAttribute('aria-pressed', String(site));
  $('codeChoice').setAttribute('aria-pressed', String(!site));
}
$('siteChoice').onclick = () => choose(true);
$('codeChoice').onclick = () => choose(false);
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
for (const kind of ['website', 'project'])
  listen(kind, async (data) => {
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
function selectWeek() {
  const w = model.review.weeks.find((item) => item.from === $('weeks').value);
  const manual = model.source === 'manual';
  field('checkin', 'visits').value = manual ? (w.visits ?? '') : '';
  field('checkin', 'outcomes').value = w.outcomes ?? '';
  field('checkin', 'action').value = w.action ?? '';
  text(
    'saveWeek',
    w.action || w.outcomes !== null || (manual && w.visits !== null) ? 'Update week' : 'Save week',
  );
}
$('weeks').onchange = selectWeek;
listen('checkin', async (data) => {
  const read = (value) => (value ? Number(value) : null);
  await request('checkin', {
    from: data.from,
    visits: read(data.visits),
    outcomes: read(data.outcomes),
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
function item(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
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
  text('suggestion', r.suggestion);
  show('followup', !!r.followup);
  text('followup', r.followup ?? '');
  $('action').replaceChildren(
    new Option('No change recorded', ''),
    ...r.actions.map((a) => new Option(a, a)),
  );
  text(
    'basis',
    (manual
      ? 'Your weekly totals.'
      : 'Visits from complete, unsampled Cloudflare weeks. You supply the ' + model.goal + '.') +
      ' Visits can repeat. The two counts do not show which visits led to ' +
      model.goal +
      '.',
  );
  show('visitLabel', manual);
  $('history').replaceChildren();
  $('weeks').replaceChildren();
  function amount(w, key) {
    const cell = item('td', fmt(w[key]));
    if (w[key] !== null) {
      const bar = document.createElement('progress');
      bar.setAttribute('aria-hidden', 'true');
      bar.max = Math.max(1, ...r.weeks.map((week) => week[key] ?? 0));
      bar.value = w[key];
      cell.append(bar);
    }
    return cell;
  }
  for (const w of r.weeks) {
    $('weeks').add(new Option(date(w.from), w.from));
    const row = document.createElement('tr');
    const label = item('td', date(w.from));
    if (w.action) label.append(item('small', w.action));
    row.append(label, amount(w, 'visits'), amount(w, 'outcomes'));
    $('history').append(row);
  }
  selectWeek();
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
$('exportWeeks').onclick = () => {
  const data = [
    ['week_start', 'visits', model.goal, 'change'],
    ...model.review.weeks.map((w) => [w.from, w.visits, w.outcomes, w.action]),
  ];
  const url = URL.createObjectURL(
    new Blob([data.map((row) => row.join(',')).join('\r\n')], { type: 'text/csv' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'riscontro-weeks.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
async function load(message = '') {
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
  text('status', message);
  if (!signedIn) {
    show('request', true);
    show('verify', false);
    return;
  }
  if (!kind) {
    show('automaticLabel', !!availableSite);
    field('website', 'automatic').checked = !!availableSite;
    text('connectedSite', 'Connect Cloudflare for ' + availableSite);
    source();
    return;
  }
  const site = kind === 'website',
    manual = provider === 'manual';
  text('heading', site ? host : 'Your project workspace');
  text(
    'period',
    r
      ? date(r.window.from) + ' – ' + date(r.window.to) + ' · UTC'
      : 'Review unavailable. Ask the workspace operator to check the source connection.',
  );
  show('business', site && !!r);
  show('collection', !manual && !!r);
  show('alertLabel', !manual);
  if (site && r) business(r, manual);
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
  if (!site && r) for (const line of r.lines) $('signals').append(item('p', line));
  for (const signal of r?.alerts.slice(0, 3) ?? [])
    $('signals').append(item('p', signal.summary + '. ' + signal.action));
  for (const key of ['weekly', 'alerts', 'paused']) field('preferences', key).checked = model[key];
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
