// Calculate nothing from the underlying counts here. The private API applies the
// same source-calendar, mapping and evidence rules as the CLI and MCP tools.
const span = (window) => window.from + ' to ' + window.to;
const number = (value) => (value === null ? '—' : value.toLocaleString('en'));
const change = (row) =>
  row.absoluteChange === null
    ? 'Withheld'
    : (row.absoluteChange > 0 ? '+' : '') + number(row.absoluteChange);
const guidance =
  'Daily counts only. The release day is excluded. A change alone cannot show what caused it. Keep sources separate.';

function basis(row, days) {
  if (row.before.observedDays === null) return 'Multiple report segments';
  return ['before', 'after']
    .map((side) => {
      const period = row[side];
      return (
        side +
        ' ' +
        period.observedDays +
        '/' +
        days +
        ' days' +
        (period.quality?.length ? ' · ' + period.quality.join(', ') : '')
      );
    })
    .join(' / ');
}
function calendarLabel(row) {
  const zones = [...new Set([row.before.timezone, row.after.timezone].filter(Boolean))];
  return zones.join(' → ') || 'Check source calendars';
}

function privateSummary(review) {
  const lines = [
    (review.demo ? 'SYNTHETIC DEMO · ' : '') + 'Private release review · ' + review.projectId,
    'Release ' + review.releaseDate + ' · Generated ' + review.generatedAt,
    'Before ' + span(review.before),
    'After ' + span(review.after),
    guidance,
  ];
  if (review.followUpDate)
    lines.push('Check again on ' + review.followUpDate + '. Provider data may arrive later.');
  for (const row of review.rows) {
    lines.push(
      '',
      row.label + ' · ' + row.resourceId + ' · ' + row.metric + ' · ' + row.methodology,
      'Before ' +
        number(row.before.value) +
        ' → After ' +
        number(row.after.value) +
        ' ' +
        row.unit +
        ' · ' +
        change(row),
      basis(row, review.daysPerSide) + ' · ' + calendarLabel(row),
      row.caveat,
    );
    if (row.reason) lines.push(row.reason);
  }
  return [...lines, '', ...review.warnings].join('\n');
}

// An all-day personal reminder. Never include a project identifier, annotation,
// workspace URL or measured value in a file that may go to a calendar provider.
function reminder(review) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Riscontro//Release review//EN',
    'BEGIN:VEVENT',
    'UID:' + crypto.randomUUID(),
    'DTSTAMP:' + new Date().toISOString().replaceAll(/[-:]/g, '').slice(0, 15) + 'Z',
    'DTSTART;VALUE=DATE:' + review.followUpDate.replaceAll('-', ''),
    'SUMMARY:Check release evidence in Riscontro',
    'DESCRIPTION:Compare ' +
      review.daysPerSide +
      ' days on either side of ' +
      review.releaseDate +
      '.',
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ];
  return new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
}

function result(review, { el, download }) {
  const comparable = review.rows.filter((row) => row.absoluteChange !== null);
  const omitted = review.rows.filter((row) => row.absoluteChange === null);
  const panel = el('section', { class: 'release-result', 'aria-label': 'Release comparison' });
  const title = el('h3', {
    text:
      (review.demo ? 'Synthetic demo · ' : '') +
      comparable.length +
      ' of ' +
      review.rows.length +
      ' daily counts comparable',
  });
  const header = el('div', { class: 'release-heading' }, [title]);
  if (review.rows.length) {
    const save = el('button', { class: 'button secondary', text: 'Download private summary' });
    save.addEventListener('click', () =>
      download(
        new Blob([privateSummary(review)], { type: 'text/plain;charset=utf-8' }),
        'riscontro-' + review.projectId + '-release-' + review.releaseDate + '.txt',
      ),
    );
    header.append(save);
  }
  panel.append(header);
  const periods = el('div', { class: 'release-periods' });
  for (const side of ['before', 'after']) {
    const window = review[side];
    const url = new URLSearchParams({ view: 'portfolio', project: review.projectId, ...window });
    periods.append(
      el('a', {
        href: '/?' + url,
        target: '_blank',
        rel: 'noopener',
        text: (side === 'before' ? 'Before' : 'After') + ' · ' + span(window) + ' ↗',
      }),
    );
  }
  panel.append(periods);
  if (review.followUpDate) {
    const calendar = el('button', { class: 'button secondary', text: 'Download calendar file' });
    calendar.addEventListener('click', () => download(reminder(review), 'riscontro-review.ics'));
    panel.append(
      el('div', { class: 'release-reminder' }, [
        el('div', {}, [
          el('strong', { text: 'Check again on ' + review.followUpDate }),
          el('div', {
            text: 'Allow a day for source calendars to close. Provider data may arrive later.',
          }),
        ]),
        calendar,
      ]),
    );
  }
  if (!review.rows.length)
    panel.append(
      el('p', {
        text: 'No daily counts for these dates. Check the project sources or choose another date.',
      }),
    );
  const grid = el('div', { class: 'release-grid' });
  for (const row of [...comparable, ...omitted]) {
    const card = el('article', { class: 'release-count' }, [
      el('h4', { text: row.label }),
      el('div', { class: 'release-meta', text: row.resourceId + ' · ' + calendarLabel(row) }),
      el('div', { class: 'release-values' }, [
        el('span', { text: number(row.before.value) + ' → ' + number(row.after.value) }),
        el('strong', { class: row.reason ? 'held' : '', text: change(row) }),
      ]),
      el('div', { class: 'release-meta', text: basis(row, review.daysPerSide) }),
    ]);
    if (row.reason) card.append(el('p', { text: row.reason }));
    card.append(
      el('details', {}, [
        el('summary', { text: 'Measurement details' }),
        el('p', { text: row.metric + ' · ' + row.methodology + ' · ' + row.unit }),
        el('p', { text: row.caveat }),
      ]),
    );
    grid.append(card);
  }
  panel.append(grid, el('p', { class: 'small', text: guidance }));
  if (review.warnings.length)
    panel.append(
      el('details', { class: 'release-warnings' }, [
        el('summary', { text: 'Source notes (' + review.warnings.length + ')' }),
        el(
          'ul',
          {},
          review.warnings.map((text) => el('li', { text })),
        ),
      ]),
    );
  return panel;
}

export function releasePanel(report, helpers) {
  const { el, api } = helpers;
  const project = report.project.id;
  const releases = report.annotations
    .filter((a) => a.kind === 'release')
    .sort((a, b) => b.date.localeCompare(a.date));
  const panel = el('details', { class: 'release-panel' }, [
    el('summary', { text: 'Review a release' }),
    el('p', {
      text: 'Compare daily counts across this project before and after a release. These dates are independent of the report filters.',
    }),
  ]);
  const form = el('form', { class: 'release-controls' });
  const date = el('input', { type: 'date', required: '', value: releases[0]?.date ?? '' });
  const duration = el(
    'select',
    {},
    [7, 14, 28].map((days) => el('option', { value: days, text: days + ' days' })),
  );
  if (releases.length) {
    const recorded = el('select', {}, [
      ...releases.map((a) => el('option', { value: a.date, text: a.title + ' · ' + a.date })),
      el('option', { value: '', text: 'Custom date' }),
    ]);
    recorded.addEventListener('change', () => {
      date.value = recorded.value;
      if (!date.value) date.focus();
    });
    date.addEventListener('input', () => {
      recorded.value = '';
    });
    form.append(el('label', {}, ['Recorded release', recorded]));
  }
  const run = el('button', { class: 'button', type: 'submit', text: 'Compare periods' });
  form.append(
    el('label', {}, ['Release date', date]),
    el('label', {}, ['Days per side', duration]),
    run,
  );
  const output = el('div', { 'aria-live': 'polite' });
  panel.append(form, output);
  let generation = 0;
  function reset() {
    generation++;
    output.replaceChildren();
    run.disabled = false;
  }
  form.addEventListener('input', reset);
  form.addEventListener('change', reset);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const request = ++generation;
    const chosen = date.value,
      days = duration.value;
    const params = new URLSearchParams({ date: chosen, days });
    run.disabled = true;
    output.replaceChildren(el('p', { text: 'Checking both periods…' }));
    try {
      const review = await api(
        '/projects/' + encodeURIComponent(project) + '/release-review?' + params,
      );
      if (request !== generation || !panel.isConnected) return;
      if (
        review.projectId !== project ||
        review.releaseDate !== chosen ||
        review.daysPerSide !== Number(days) ||
        review.demo !== report.demo ||
        !Array.isArray(review.rows) ||
        (review.followUpDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(review.followUpDate))
      )
        throw Error('Mismatched review.');
      output.replaceChildren(result(review, helpers));
    } catch {
      if (request === generation)
        output.replaceChildren(
          el('p', {
            role: 'alert',
            text: 'Could not load this release review. Check the date and try again. Your project report is still available.',
          }),
        );
    } finally {
      if (request === generation) run.disabled = false;
    }
  });
  return panel;
}
