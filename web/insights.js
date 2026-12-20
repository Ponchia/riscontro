// Keep comparisons within one source, calendar, tag and provenance.
const sources = {
  weekly: 'Weekly check-in',
  github: 'GitHub',
  pypi: 'PyPI',
  npm: 'npm',
  cloudflare: 'Cloudflare',
  netlify: 'Netlify Forms',
  ga4: 'Google Analytics 4',
  channel: 'GA4 channel',
  profile: 'Google Business Profile',
  cal: 'Cal.com',
  stripe: 'Stripe',
  sponsors: 'GitHub Sponsors',
  campaign: 'Campaign',
  mailchimp: 'Mailchimp',
};
const num = (v) => (v == null ? '—' : v.toLocaleString());
const item = (tag, text = '', style = '') => {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = style;
  return n;
};
const hint = (t) => item('p', t, 'hint');
const label = (key) => {
  if (!key) return 'No measure selected';
  const [source, metric, tag] = key.split('/');
  const name = metric === 'open_issues' ? 'open issues and PRs' : metric.replaceAll('_', ' ');
  return [
    sources[source] ?? source,
    name,
    tag === 'archive' && ['npm', 'pypi'].includes(source) ? 'imported file' : tag,
  ]
    .filter(Boolean)
    .join(' · ');
};
const sunday = (monday) => new Date(Date.parse(monday) + 6 * 86400000).toISOString().slice(0, 10);
const stamp = (d) =>
  new Date(d).toLocaleDateString(undefined, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const diff = (a, b) => (a == null || b == null ? '—' : (b > a ? '+' : '') + num(b - a));
function timing(row, w, p) {
  if (w.closed) return 'Closed';
  if (!p) return 'Missing';
  if (p.provisional) return 'Provisional';
  if (row.mode === 'snapshot') return p.asOf === sunday(w.from) ? 'Sunday' : 'Earlier snapshot';
  if (row.mode === 'checkin') return 'Reported';
  return p.days === 7 ? 'Complete' : 'Partial';
}
export function periods(view, key, end, count, skipEvent = false) {
  const row = view.rows.find((r) => r.key === key);
  const samples = view.weeks.map((week, i) => {
    const p = row.points[i];
    const status = timing(row, week, p);
    return { week, p, status, valid: ['Complete', 'Reported', 'Sunday'].includes(status) };
  });
  function period(stop) {
    const values = samples.slice(stop - count + 1, stop + 1);
    const last = values.at(-1);
    const subset = row.mode === 'snapshot' ? [last] : values;
    const incomplete = subset.some((v) => !v.valid) || values.some((v) => v.week.closed);
    const total = incomplete ? null : subset.reduce((n, v) => n + v.p.value, 0);
    return {
      values,
      total: Number.isSafeInteger(total) ? total : null,
      start: values[0].week.from,
      end: sunday(last.week.from),
    };
  }
  return { row, samples, prior: period(end - count - (skipEvent ? 1 : 0)), recent: period(end) };
}
export function weeklyCsv(row, samples) {
  // Identifiers are provider enums and validated tags. Do not include
  // arbitrary project names, release titles or links in spreadsheet cells.
  const output = ['source,metric,tag,week_start,reported_value,status,reported_days,snapshot_date'];
  for (const { week, p, status } of samples)
    output.push(
      [
        row.source,
        row.metric,
        row.tag,
        week.from,
        p?.value ?? '',
        status,
        row.mode === 'checkin' ? '' : (p?.days ?? 0),
        p?.asOf ?? '',
      ].join(','),
    );
  return output.join('\r\n') + '\r\n';
}
export function tools({ api, save, button, field, form, download, model, open, repair }) {
  const portal = model.portal;
  function board(root, data) {
    root.append(
      hint(
        stamp(data.window.from) +
          ' – ' +
          stamp(data.window.to) +
          ' · Your workspaces only. The previous week appears first.',
      ),
    );
    const status = {
      review: 'Check connections',
      threads: 'Waiting for a reply',
      target: 'Below target',
      decline: 'Down at least 30%',
      incomplete: 'Missing readings',
      waiting: 'Check queued',
      closed: 'Planned closure',
      paused: 'Paused',
      ready: 'Reported',
    };
    const order = Object.keys(status);
    const cards = [...data.cards].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
    const grid = item('div', '', 'owner-board');
    const bar = item('div', '', 'board-tools');
    const filter = field(bar, 'Show workspaces', 'find', [
      ['all', 'All (' + cards.length + ')'],
      ['attention', 'Needs attention'],
      ['website', 'Websites'],
      ['project', 'Projects'],
    ]);
    root.append(bar, grid);
    function paint() {
      grid.replaceChildren();
      for (const c of cards) {
        if (
          filter.value === 'attention'
            ? !['review', 'threads', 'target', 'decline', 'incomplete', 'waiting'].includes(
                c.status,
              )
            : filter.value !== 'all' && filter.value !== c.kind
        )
          continue;
        const card = item('article', '', 'portfolio-card');
        const head = item('div', '', 'growthHeading');
        head.append(
          item('span', c.kind === 'website' ? 'Website' : 'Project', 'tag'),
          item('span', status[c.status], 'state ' + c.status),
        );
        card.append(head, item('h3', c.label), hint(label(c.focus)));
        const line = item('div', '', 'board-totals');
        line.append(item('span', num(c.prior)), item('span', '→'), item('strong', num(c.recent)));
        if (c.prior != null && c.recent != null)
          line.append(item('small', diff(c.prior, c.recent)));
        card.append(line);
        if (c.status === 'incomplete' && !c.latest)
          card.append(
            hint(
              c.kind === 'website'
                ? 'Add a check-in or import your daily totals.'
                : 'Review the connection or bring in older package counts.',
            ),
          );
        if (c.recent == null && c.latest)
          card.append(
            hint(
              'Recorded ' +
                num(c.latest.value) +
                (c.latest.asOf ? ' on ' + stamp(c.latest.asOf) : '') +
                '. Comparison withheld.',
            ),
          );
        if (c.shortfall) {
          const step = {
            bookings: 'Try booking on a phone.',
            orders: 'Check the cart and checkout.',
            enquiries: 'Test the contact form and its confirmation.',
            calls: 'Check the phone link on a small screen.',
            signups: 'Try the sign-up form.',
          };
          card.append(
            hint(
              num(c.shortfall.count) +
                ' of ' +
                num(c.shortfall.target) +
                ' ' +
                c.shortfall.metric +
                ' last week. ' +
                step[c.shortfall.metric],
            ),
          );
        }
        if (c.status === 'decline')
          card.append(
            hint(
              'Check the weeks on either side of your last change. One drop alone cannot establish a trend.',
            ),
          );
        if (c.pending)
          card.append(hint(c.pending + ' external threads past your waiting threshold.'));
        if (c.issues)
          card.append(hint(c.issues + ' source warnings. Check the last successful readings.'));
        if (c.releases) card.append(hint('Releases this week · ' + c.releases));
        if (c.id === portal.id) button(card, 'Explore trends', () => open('trends'));
        else
          button(card, 'Open ' + c.label, async () => {
            await api('switch', c.id);
            location.replace('/account');
          });
        grid.append(card);
      }
      if (!grid.children.length) grid.append(hint('No workspaces match this filter.'));
    }
    filter.onchange = paint;
    paint();
    root.append(
      hint(
        'Choose a measure in Trends to keep it on this board. A dash means a complete comparison is unavailable. Each workspace keeps its own units.',
      ),
    );
    button(root, 'Manage workspaces', () => open('spaces'));
  }
  function trends(root, data) {
    if (data.unavailable)
      root.append(
        hint(
          'Some local source data could not be opened. Check the connection before drawing conclusions.',
        ),
      );
    if (!data.rows.length) {
      root.append(hint('No weekly history yet. Import totals or connect a source.'));
      button(root, 'Add history', () => open('imports'));
      return;
    }
    const controls = item('div', '', 'trend-controls');
    const metric = field(
      controls,
      'Measure',
      'metric',
      data.rows.map((s) => [s.key, label(s.key)]),
      data.focus,
    );
    const secondary =
      data.rows.length > 1
        ? field(controls, 'Also show', 'secondary', [
            ['', 'One measure'],
            ...data.rows.map((s) => [s.key, label(s.key)]),
          ])
        : null;
    const span = field(
      controls,
      'Weeks per period',
      'span',
      [
        ['1', '1 week'],
        ['4', '4 weeks'],
        ['8', '8 weeks'],
        ['13', '13 weeks'],
        ['26', '26 weeks'],
      ],
      '4',
    );
    const end = field(controls, 'Week ending', 'end', []);
    const anchor = data.events.length
      ? field(controls, 'Compare around', 'anchor', [
          ['', 'Adjacent periods'],
          ...data.events.map((e, i) => [String(i), stamp(e.date) + ' · ' + e.label]).reverse(),
        ])
      : null;
    const body = item('div');
    body.setAttribute('aria-live', 'polite');
    root.append(controls, body);
    function dates() {
      const prev = end.value;
      end.replaceChildren();
      for (let i = data.weeks.length - 1; i >= Number(span.value) * 2 - 1; i--)
        end.append(new Option(stamp(sunday(data.weeks[i].from)), String(i)));
      if (prev && Number(prev) >= Number(span.value) * 2 - 1) end.value = prev;
    }
    function paint() {
      body.replaceChildren();
      const event = anchor?.value ? data.events[Number(anchor.value)] : null;
      const count = Number(span.value);
      end.disabled = !!event;
      const index = event
        ? data.weeks.findIndex((w) => event.date >= w.from && event.date <= sunday(w.from))
        : null;
      const endIndex = event ? index + count : Number(end.value);
      if (event && (index < count || endIndex >= data.weeks.length)) {
        body.append(
          hint(
            index < count
              ? 'Too few earlier weeks. Choose a shorter period or a later event.'
              : 'More time is needed after this event. Wait for a complete period or choose a shorter one.',
          ),
        );
        if (event.kind === 'milestone')
          button(body, 'Remove milestone · ' + event.label, () =>
            save(
              'milestone',
              { date: event.date, label: event.label, remove: true },
              'Milestone removed.',
            ),
          );
        return;
      }
      if (event) {
        end.value = String(endIndex);
        body.append(
          hint(
            'Event · ' + event.label + '. Week of ' + stamp(data.weeks[index].from) + ' excluded.',
          ),
        );
      }
      const { row, prior, recent, samples } = periods(data, metric.value, endIndex, count, !!event);
      if (secondary) {
        for (const option of secondary.options) option.disabled = option.value === metric.value;
        if (secondary.value === metric.value) secondary.value = '';
      }
      const notes = new Set();
      function summary({ row, prior, recent }, showLabel) {
        if (showLabel) body.append(item('h3', label(row.key)));
        const tiles = item('div', '', 'period-tiles');
        for (const [name, v] of [
          [event ? 'Before' : 'Previous', prior],
          [event ? 'After' : 'Selected', recent],
        ]) {
          const t = item('article');
          t.append(
            item('div', name, 'tag'),
            item('strong', num(v.total)),
            item('small', stamp(v.start) + ' – ' + stamp(v.end)),
          );
          tiles.append(t);
        }
        const delta = item('article', '', 'contrast');
        delta.append(
          item('div', row.mode === 'snapshot' ? 'Net change' : 'Difference', 'tag'),
          item('strong', diff(prior.total, recent.total)),
          item(
            'small',
            prior.total === null || recent.total === null
              ? 'Incomplete comparison'
              : 'Same measure and period length',
          ),
        );
        tiles.append(delta);
        body.append(tiles);
        repair(body, { row, prior, recent }, label(row.key));
        if (row.mode === 'snapshot')
          notes.add(
            'Each week shows its last snapshot. Only Sunday readings at both period ends are compared. A change in the count is a net change.',
          );
        else
          notes.add(
            'Totals require every week in the period. Missing days, provisional readings and planned closures stop the comparison. A zero is a recorded value.',
          );
        if (row.source === 'stripe')
          notes.add('Amounts use the currency’s minor units. No currency conversion.');
        if (['npm', 'pypi'].includes(row.source))
          notes.add(
            'File imports and live counts are separate. Downloads include repeat installations and automation.',
          );
        if (row.source === 'mailchimp')
          notes.add('Campaign totals are lifetime figures grouped by send date.');
      }
      const extra = secondary?.value
        ? periods(data, secondary.value, endIndex, count, !!event)
        : null;
      summary({ row, prior, recent }, !!extra);
      if (extra) {
        summary(extra, true);
        notes.add(
          'Each measure has its own scale, unit and calendar. Similar movement does not establish a conversion.',
        );
      }
      for (const note of notes) body.append(hint(note));
      const selected = [...prior.values, ...recent.values];
      const peak = Math.max(1, ...selected.map((v) => v.p?.value ?? 0));
      const other = extra ? [...extra.prior.values, ...extra.recent.values] : [];
      const secondPeak = Math.max(1, ...other.map((v) => v.p?.value ?? 0));
      const chart = item('div', '', 'week-plot');
      const annotations = data.events.filter((e) => e.date >= prior.start && e.date <= recent.end);
      function plot(series, reading, scale, index, second = false) {
        const { week, p, status, valid } = reading;
        const line = item(
          'div',
          '',
          'plot-line' +
            (second ? ' secondary' : '') +
            (index >= prior.values.length ? ' newer' : '') +
            (valid ? '' : ' gap'),
        );
        const mark = item('meter');
        mark.min = 0;
        mark.max = scale;
        mark.value = p?.value ?? 0;
        mark.setAttribute('aria-hidden', 'true');
        const note = p?.asOf
          ? stamp(p.asOf)
          : series.mode === 'total' && p
            ? p.days + '/7 days'
            : status;
        const summary =
          extra && row.metric !== extra.row.metric
            ? series.metric.replaceAll('_', ' ')
            : label(series.key);
        line.append(
          item('span', extra ? summary : stamp(week.from)),
          mark,
          item('strong', num(p?.value)),
          item('small', valid || note === status ? note : note + ' · ' + status),
        );
        return line;
      }
      for (const [index, value] of selected.entries()) {
        const { week } = value;
        if (index === 0 || index === prior.values.length)
          chart.append(item('h3', index ? 'Selected period' : 'Previous period'));
        if (extra) chart.append(item('h4', stamp(week.from)));
        chart.append(plot(row, value, peak, index));
        if (extra) chart.append(plot(extra.row, other[index], secondPeak, index, true));
        for (const entry of annotations.filter(
          (e) => e.date >= week.from && e.date <= sunday(week.from),
        )) {
          const event = item('div', '', 'week-event');
          event.append(item('span', stamp(entry.date) + ' · ' + entry.label));
          if (entry.kind === 'milestone')
            button(event, 'Remove milestone · ' + entry.label, () =>
              save(
                'milestone',
                { date: entry.date, label: entry.label, remove: true },
                'Milestone removed.',
              ),
            );
          chart.append(event);
        }
      }
      const actions = item('div', '', 'trend-buttons');
      button(actions, data.pin === row.key ? 'Unpin from portfolio' : 'Pin to portfolio', () =>
        save('focus', data.pin === row.key ? '' : row.key, 'Portfolio measure updated.'),
      );
      button(actions, 'Download 52 weeks', () =>
        download('riscontro-weeks.csv', weeklyCsv(row, samples), 'text/csv'),
      );
      body.append(actions, chart);
      if (event?.kind === 'milestone')
        button(body, 'Remove milestone · ' + event.label, () =>
          save(
            'milestone',
            { date: event.date, label: event.label, remove: true },
            'Milestone removed.',
          ),
        );
      if (extra)
        button(actions, 'Download second measure', () =>
          download('riscontro-second-measure.csv', weeklyCsv(extra.row, extra.samples), 'text/csv'),
        );
      if (data.capped) body.append(hint('Only the latest 104 release markers are shown.'));
      if (annotations.length)
        body.append(
          hint('Events give context. Activity in the same week does not establish cause.'),
        );
    }
    dates();
    paint();
    metric.onchange = paint;
    span.onchange = () => {
      dates();
      paint();
    };
    end.onchange = paint;
    if (anchor) anchor.onchange = paint;
    if (secondary) secondary.onchange = paint;
    const edit = item('details');
    edit.append(item('summary', 'Add a milestone'));
    const action = form(edit, 'Save milestone', (v) =>
      save('milestone', { date: v.date, label: v.label, remove: false }, 'Milestone saved.'),
    );
    const date = field(action.f, 'Milestone date', 'date', 'date', data.weeks.at(-1).from);
    date.min = data.weeks[0].from;
    date.max = sunday(data.weeks.at(-1).from);
    field(action.f, 'What happened?', 'label', data.milestones);
    action.end();
    root.insertBefore(edit, body);
  }
  function packages(root) {
    const registries = ['npm', 'pypi'].filter((name) => portal.project?.[name]);
    if (!registries.length) return;
    const area = item('details');
    area.append(
      item('summary', 'Recover package downloads'),
      hint(
        'Use a saved npm range, a PyPI Stats report without mirrors, or the daily CSV template. Include only completed UTC dates from ' +
          portal.earliestDaily +
          ' onward. Blank counts stay unknown.',
      ),
    );
    const preview = item('div');
    const step = form(area, 'Preview package history', async (v) => {
      preview.replaceChildren();
      const file = picker.files[0];
      if (!file || file.size > 98304) throw Error('Choose a file up to 96 KiB.');
      const payload = {
        provider: v.provider,
        format: v.format,
        data: (await file.text()).replace(/^\uFEFF/, ''),
      };
      if (new TextEncoder().encode(JSON.stringify(payload)).length > 129000)
        throw Error('Split the file by date and preview again.');
      const plan = await api('package-history', payload);
      if (file !== picker.files[0] || provider.value !== v.provider || format.value !== v.format)
        return;
      preview.append(
        item('h3', plan.window.from + ' – ' + plan.window.to),
        hint(
          plan.newDays +
            (plan.newDays === 1 ? ' new day · ' : ' new days · ') +
            plan.matchingDays +
            ' already saved · ' +
            plan.missingDays +
            ' missing from this file',
        ),
      );
      if (plan.blocked)
        preview.append(
          hint(
            'Import blocked. Check ' +
              plan.differingDays +
              ' conflicting days, starting with ' +
              plan.firstDifferences.join(', ') +
              '. Saved history is unchanged.',
          ),
        );
      else if (!plan.newDays) preview.append(hint('Nothing new to save.'));
      else
        button(
          preview,
          'Save package history',
          () =>
            save(
              'package-history',
              { ...payload, confirm: plan.confirm },
              'History saved. See imported readings in Trends.',
            ),
          '',
        );
      for (const gap of plan.firstMissingRanges)
        preview.append(hint('Missing · ' + gap.from + ' – ' + gap.to));
    });
    const provider = field(
      step.f,
      'Package source',
      'provider',
      registries.map((k) => [k, sources[k] + ' · ' + portal.project[k]]),
    );
    const format = field(step.f, 'Archive format', 'format', [
      ['csv', 'Daily CSV'],
      ['json', 'Provider JSON'],
    ]);
    button(step.f, 'Download package template', async () => {
      const v = { provider: provider.value, format: format.value };
      const { template } = await api('package-history', v);
      download(
        v.provider + '-history.' + v.format,
        template,
        v.format === 'csv' ? 'text/csv' : 'application/json',
      );
    });
    const picker = field(step.f, 'Package history file', 'archive', 'file');
    picker.accept = '.csv,.json';
    step.f.addEventListener('input', () => preview.replaceChildren());
    step.end();
    area.append(preview);
    root.append(area);
  }
  return { packages, board, trends };
}
