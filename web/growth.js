// All drafts and file downloads stay in this document. The dashboard can
// read reports but never writes to SQLite or contacts a provider.
const number = (n) => (n == null ? '—' : n.toLocaleString('en'));
const diff = (n) => (n == null ? 'Withheld' : (n > 0 ? '+' : '') + number(n));
const stamp = (d) =>
  new Date(d + 'T00:00:00Z').toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
const slug = '[a-z][a-z0-9_\\-]{0,63}';

function controls(el, download) {
  const text = (tag, value, cls = '') => el(tag, { text: value, class: cls });
  const hint = (value) => text('p', value, 'small muted');
  const field = (title, input) => el('label', {}, [title, input]);
  const input = (placeholder, attrs = {}) =>
    el('input', { type: 'text', placeholder, spellcheck: 'false', ...attrs });
  const button = (title, type = 'button') =>
    el('button', { class: 'button secondary', type, text: title });
  const options = (items) =>
    el(
      'select',
      {},
      items.map(([value, text]) => el('option', { value, text })),
    );
  const row = (children) => el('div', { class: 'inbox-filters' }, children);
  const record = (heading, detail, value) =>
    el('div', { class: 'growth-record' }, [
      el('div', {}, [text('strong', heading), hint(detail)]),
      text('b', value),
    ]);
  const file = (data, name) =>
    download(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }), name);
  return { text, hint, field, input, button, options, row, record, file };
}

export function onboarding(el, download) {
  const { text, hint, field, input, button, row, file } = controls(el, download);
  const project = input('my-project', {
    required: '',
    pattern: slug,
    title: 'Start with a lowercase letter. Use lowercase letters, digits, underscores or hyphens.',
  });
  const sourceSet = () => ({
    github: input('owner/repository', { maxlength: 180 }),
    npm: input('@example/package', { maxlength: 214 }),
    pypi: input('package-name', { maxlength: 128 }),
  });
  const own = sourceSet(),
    peer = sourceSet();
  const fields = (s) =>
    row([
      field('GitHub repository', s.github),
      field('npm package', s.npm),
      field('PyPI package', s.pypi),
    ]);
  const site = input('example.org', { maxlength: 253 });
  const zone = input('Europe/Zurich', { value: 'UTC', maxlength: 64 });
  const status = el('p', { role: 'status' });
  const save = button('Download starter configuration');
  const next = el('div');
  const form = el(
    'form',
    { class: 'growth post-draft', autocomplete: 'off', 'aria-label': 'Project setup' },
    [
      text('h3', 'Start a private workspace'),
      hint(
        'Use a new folder. Enter at least one source for your project. Public repository and package checks need no token. No account or tracking script is created.',
      ),
      row([field('Project ID', project)]),
      fields(own),
      el('details', {}, [
        text('summary', 'Add a Plausible website'),
        hint(
          'Enter the site domain and its reporting timezone. Keep PLAUSIBLE_API_KEY in the collector environment.',
        ),
        row([field('Website domain', site), field('Reporting timezone', zone)]),
      ]),
      el('details', {}, [
        text('summary', 'Add a public competitor'),
        hint('Choose the same public source type to compare like-for-like counts.'),
        fields(peer),
      ]),
      button('Review setup', 'submit'),
      status,
      next,
    ],
  );
  const invalidate = () => {
    next.replaceChildren();
    status.textContent = '';
  };
  form.addEventListener('input', invalidate);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    invalidate();
    try {
      const resources = [],
        projects = [],
        connections = [],
        seen = new Set();
      function add(id, fields, website) {
        const refs = [];
        function bind(provider, identity, details) {
          if (seen.has(provider + ':' + identity.toLowerCase()))
            throw Error('Choose a different source for the competitor.');
          seen.add(provider + ':' + identity.toLowerCase());
          const key = (fields === peer ? 'peer-' : '') + provider;
          resources.push({ id: key, provider, ...details });
          refs.push({ resource: key });
        }
        const repo = fields.github.value
          .trim()
          .replace(/^https:\/\/github\.com\//, '')
          .replace(/\/$/, '');
        if (repo) {
          if (
            !/^[a-zA-Z0-9][a-zA-Z0-9-]*\/[a-zA-Z0-9_.-]+$/.test(repo) ||
            /^\.{1,2}$/.test(repo.split('/')[1])
          )
            throw Error('Use a GitHub owner and repository, such as example/library.');
          bind('github', repo, { repository: repo, groups: ['repository', 'releases'] });
        }
        const npm = fields.npm.value.trim();
        if (npm) {
          if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(npm))
            throw Error('Check the lowercase npm package name.');
          bind('npm', npm, { package: npm });
        }
        const pypi = fields.pypi.value
          .trim()
          .toLowerCase()
          .replace(/[-_.]+/g, '-');
        if (pypi) {
          if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pypi)) throw Error('Check the PyPI package name.');
          bind('pypi', pypi, { package: pypi });
        }
        if (website) {
          const timezone = zone.value.trim();
          if (!/^(?:[a-z0-9][a-z0-9-]*\.)+[a-z0-9-]+$/.test(website))
            throw Error('Enter the site domain without a path.');
          try {
            new Intl.DateTimeFormat('en', { timeZone: timezone });
          } catch {
            throw Error('Enter a valid website timezone.');
          }
          connections.push({ id: 'website', provider: 'plausible', tokenEnv: 'PLAUSIBLE_API_KEY' });
          bind('plausible', website, { connection: 'website', siteId: website, timezone });
        }
        if (!refs.length) throw Error('Add a repository, package or website first.');
        projects.push({ id, label: id, resources: refs });
      }
      add(project.value, own, site.value.trim().toLowerCase());
      if (Object.values(peer).some((x) => x.value.trim()))
        add(project.value === 'competitor' ? 'peer' : 'competitor', peer);
      const config = { version: 1, connections, resources, projects };
      status.textContent =
        projects.length +
        (projects.length === 1 ? ' project · ' : ' projects · ') +
        resources.length +
        (resources.length === 1 ? ' source. ' : ' sources. ') +
        'Review the identifiers before collecting.';
      const ready = save.cloneNode(true);
      ready.addEventListener('click', () => file(config, 'riscontro.config.json'));
      next.append(
        ...resources.map((r) => hint(r.id + ' · ' + (r.repository ?? r.package ?? r.siteId))),
        ready,
        hint(
          'Save the file in an empty directory. From that directory use the installed Riscontro CLI. Validate and plan offline first.',
        ),
        text('code', 'riscontro validate\nriscontro plan'),
        hint(
          'When ready, collect from the selected providers and start the private dashboard. The website source needs its environment variable.',
        ),
        text('code', 'riscontro sync --ready-only\nriscontro serve'),
        hint(
          'Open your project and choose Impact timeline. To discover posts, build a watchlist in Discussions.',
        ),
      );
    } catch (error) {
      status.textContent = error.message;
    }
  });
  return form;
}

export async function impactPanel(el, download, api, report) {
  const { text, hint, field, input, button, options, row, record, file } = controls(el, download);
  const { from, to } = report.window;
  const base = '/projects/' + report.project.id + '/impact?' + new URLSearchParams({ from, to });
  const data = await api(base);
  const db = data.demo
    ? ' --db .riscontro/' +
      (data.workspace === 'Riscontro / evidence-first portfolio · SYNTHETIC'
        ? 'demo-evidence'
        : 'demo') +
      '.db'
    : '';
  const box = el('div', { class: 'growth post-draft' });
  const nav = el('div', { class: 'inbox-choices', role: 'group', 'aria-label': 'Impact views' });
  const content = el('div');
  const exportData = button('Download impact JSON');
  exportData.addEventListener('click', () => file(data, 'riscontro-impact.json'));
  box.append(
    hint(stamp(from) + ' – ' + stamp(to) + ' · ' + data.guidance),
    nav,
    content,
    exportData,
  );
  const metricName = (s) => s.label + ' · ' + s.resourceId;
  function timeline() {
    const select = options(data.metrics.map((s, i) => [i, metricName(s)]));
    const only = el('input', { type: 'checkbox' });
    const chart = el('div', { class: 'impact-chart' });
    const details = hint('');
    content.append(
      row([field('Daily series', select)]),
      details,
      el('label', { class: 'post-confirm' }, [only, 'Only dates with events or alerts']),
      chart,
    );
    function draw() {
      chart.replaceChildren();
      const metric = data.metrics[Number(select.value)];
      select.disabled = !metric;
      details.textContent = metric
        ? metric.timezone +
          ' · ' +
          (metric.aggregation === 'latest' ? 'Snapshots, not daily gains.' : 'Daily counts.') +
          ' Dashes indicate no usable reading.'
        : 'No eligible closed-day measurements in this window.';
      const values = new Map(metric?.points.map((p) => [p.date, p.value]));
      const max = Math.max(1, ...values.values());
      const byDate = new Map();
      const insert = (date, item) => {
        if (!byDate.has(date)) byDate.set(date, []);
        byDate.get(date).push(item);
      };
      for (const e of data.events)
        insert(e.date, text('span', e.kind + ' · ' + e.title, 'impact-event'));
      for (const a of data.alerts)
        insert(a.date, text('span', a.kind + ' · ' + a.summary, 'impact-event impact-signal'));
      for (let day = Date.parse(to); day >= Date.parse(from); day -= 86400000) {
        const date = new Date(day).toISOString().slice(0, 10);
        const events = byDate.get(date) ?? [];
        if (only.checked && !events.length) continue;
        const value = values.get(date);
        chart.append(
          el('div', { class: 'impact-day' }, [
            text('time', stamp(date)),
            el('div', { class: 'impact-reading' }, [
              ...(value === undefined
                ? []
                : [el('meter', { min: 0, max, value, 'aria-label': date + ' ' + metric.label })]),
              text('b', number(value)),
            ]),
            el('div', { class: 'impact-events' }, events),
          ]),
        );
      }
      if (!chart.childNodes.length) chart.append(hint('No events or alerts for these dates.'));
    }
    select.addEventListener('change', draw);
    only.addEventListener('change', draw);
    draw();
    if (data.referrals) {
      content.append(text('h4', 'Referring hosts'), hint(data.referrals.guidance));
      for (const r of data.referrals.items)
        content.append(
          record(
            r.host,
            r.resourceId + ' · ' + r.period.from + ' to ' + r.period.to,
            number(r.value) + ' ' + r.label,
          ),
        );
    }
  }
  function engagement() {
    content.append(
      hint(
        'Last reading per UTC day. Changes compare consecutive checks within these dates. A missing count stays unknown.',
      ),
    );
    if (!data.history.length) {
      content.append(
        hint('No dated checks here yet. Use Check counts in Discussions or run your watchlist.'),
      );
      return;
    }
    const select = options(
      data.history.map((p, i) => [i, p.label + ' · ' + p.published + ' · ' + p.id.slice(-8)]),
    );
    const readings = el('div');
    function show() {
      const p = data.history[Number(select.value)];
      readings.replaceChildren(
        text('h4', p.label),
        hint('Published ' + p.published + ' · ' + p.resource + ' · ' + p.id.slice(-8)),
      );
      for (const [i, s] of p.readings.entries()) {
        const prior = p.readings[i - 1];
        const values = Object.entries(s.counts).map(([field, n]) => {
          const old = prior?.counts[field];
          return field + ' ' + number(n) + (old === undefined ? '' : ' (' + diff(n - old) + ')');
        });
        readings.append(record(stamp(s.on), values.join(' · '), prior ? '' : 'First shown'));
      }
    }
    select.addEventListener('change', show);
    content.append(row([field('Tracked post', select)]), readings);
    show();
  }
  function campaigns() {
    content.append(
      hint(
        'Compare each campaign with the preceding period of equal length. Include both periods in the selected dates. Overlapping launches can affect both.',
      ),
    );
    if (!data.campaigns.length) content.append(hint('No campaigns intersect these dates.'));
    const metrics = data.metrics.filter((m) => m.aggregation === 'sum');
    const select = options(metrics.map((m, i) => [i, metricName(m)]));
    const results = el('div');
    function show() {
      results.replaceChildren();
      for (const c of data.campaigns) {
        const s = c.rows[Number(select.value)];
        results.append(
          record(
            c.label + ' · ' + c.channel,
            c.from + ' to ' + c.to + ' · ' + c.id,
            s ? diff(s.change) : 'No eligible series',
          ),
          hint(
            'Before ' +
              number(s?.before) +
              ' → during ' +
              number(s?.during) +
              ' · ' +
              (s?.timezone ?? '') +
              ' · ' +
              c.discussions +
              (c.discussions === 1 ? ' discussion · ' : ' discussions · ') +
              c.releases +
              (c.releases === 1 ? ' release' : ' releases') +
              ' across both periods',
          ),
        );
        if (c.partialContext)
          results.append(
            hint('Expand dates to include ' + c.baseline.from + ' through ' + c.to + '.'),
          );
        if (c.overlaps.length)
          results.append(hint('Also active during the comparison · ' + c.overlaps.join(', ')));
      }
    }
    if (metrics.length) content.append(row([field('Compare campaigns by', select)]));
    select.addEventListener('change', show);
    content.append(results);
    show();
    const id = input('launch', { pattern: slug, required: '' }),
      label = input('Product launch', { maxlength: 80, required: '' }),
      channel = input('Newsletter', { maxlength: 80, required: '' });
    const start = input('', { type: 'date', required: '' }),
      end = input('', { type: 'date', required: '' });
    const status = el('div', { role: 'status' });
    const form = el('form', { autocomplete: 'off', 'aria-label': 'Campaign details' }, [
      text('h4', 'Track a campaign'),
      row([field('Campaign ID', id), field('Name', label), field('Channel', channel)]),
      row([field('Start date', start), field('End date', end)]),
      button('Download campaign', 'submit'),
      status,
    ]);
    form.addEventListener('input', () => status.replaceChildren());
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (
        !label.value.trim() ||
        !channel.value.trim() ||
        end.value < start.value ||
        end.valueAsNumber - start.valueAsNumber > 30 * 86400000
      ) {
        status.textContent = 'Enter a name, channel and 1–31 consecutive days.';
        return;
      }
      file(
        {
          id: id.value,
          label: label.value.trim(),
          channel: channel.value.trim(),
          from: start.value,
          to: end.value,
        },
        'campaign.json',
      );
      status.replaceChildren(
        hint(
          'Move campaign.json into .riscontro/ and preview. Add --apply after review. Use the same database as this dashboard.',
        ),
        text(
          'code',
          'node dist/cli.js campaign ' +
            report.project.id +
            ' --input .riscontro/campaign.json' +
            db,
        ),
      );
    });
    content.append(form);
  }
  function benchmarks() {
    content.append(
      hint(
        'Compare public GitHub snapshots or complete npm and PyPI downloads for the same dates. Private traffic, authenticated resources and shared targets are excluded.',
      ),
    );
    const peer = options([['', 'Choose a project'], ...data.peers.map((p) => [p.id, p.label])]);
    const results = el('div', { role: 'status' });
    let revision = 0;
    peer.addEventListener('change', async () => {
      const version = ++revision;
      delete data.comparison;
      results.replaceChildren();
      if (!peer.value) return;
      results.append(hint('Comparing saved measurements…'));
      try {
        const response = await api(base + '&peer=' + encodeURIComponent(peer.value));
        if (version !== revision || !peer.isConnected) return;
        data.comparison = response.comparison;
        results.replaceChildren();
        if (!response.comparison.rows.length)
          results.append(
            hint('No comparable public series. Add the same public source type on each project.'),
          );
        for (const r of response.comparison.rows)
          results.append(
            record(
              r.label + ' · ' + r.basis,
              'Yours ' +
                number(r.own) +
                ' (' +
                r.resource +
                ') · peer ' +
                number(r.peer) +
                ' (' +
                r.peerResource +
                ')',
              diff(r.gap),
            ),
          );
      } catch {
        if (version === revision)
          results.replaceChildren(
            hint('Could not compare these projects. Check the selection and retry.'),
          );
      }
    });
    content.append(row([field('Compare with', peer)]), results);
  }
  function alerts() {
    content.append(
      hint(
        'Daily changes use the previous seven observed days. Period changes need complete, comparable evidence. Check for tracking issues before acting.',
      ),
    );
    if (!data.alerts.length)
      content.append(
        hint('No qualifying changes in this window. Review gaps before drawing conclusions.'),
      );
    for (const a of data.alerts) content.append(record(a.summary, a.action, a.date));
    content.append(
      text('h4', 'Weekly review and monitoring'),
      hint(
        'Preview locally, then add --apply --interval-hours 6 to keep the monitor running. It archives the last complete week and new alerts. Stop it with Ctrl+C.',
      ),
      text('code', 'node dist/cli.js monitor --archive .riscontro/reviews' + db),
      hint(
        data.demo
          ? 'Demo runs are offline only.'
          : 'Add --sync for due metrics. For live searches, add --input .riscontro/watch.json --fetch with --apply. Stack Overflow also requires --quota-root DIR.',
      ),
    );
  }
  for (const [name, render] of [
    ['Timeline', timeline],
    ['Engagement', engagement],
    ['Campaigns', campaigns],
    ['Benchmarks', benchmarks],
    ['Alerts', alerts],
  ]) {
    const tab = button(name);
    tab.addEventListener('click', () => {
      for (const item of nav.children) item.setAttribute('aria-pressed', String(item === tab));
      content.replaceChildren();
      render();
    });
    nav.append(tab);
  }
  nav.firstChild.click();
  return box;
}
