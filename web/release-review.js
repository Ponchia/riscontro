// Calculate nothing from the underlying counts here. The private API applies the
// same source-calendar, mapping and evidence rules as the CLI and MCP tools.
const span = (window) => window.from + ' to ' + window.to;
const number = (value) => (value === null ? '—' : value.toLocaleString('en'));
const change = (row) =>
  row.absoluteChange === null
    ? 'Withheld'
    : (row.absoluteChange > 0 ? '+' : '') + number(row.absoluteChange);
function guidance(review) {
  return review.discussion
    ? 'The UTC post date is excluded in each source calendar. A change alone cannot show what caused it. Check nearby releases and other promotion.'
    : 'Daily counts only. The release day is excluded. A change alone cannot show what caused it. Keep sources separate.';
}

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
    (review.demo ? 'SYNTHETIC DEMO · ' : '') +
      (review.discussion ? 'Private discussion review · ' : 'Private release review · ') +
      review.projectId,
    (review.discussion ? 'Post date ' : 'Release ') +
      review.releaseDate +
      ' · Generated ' +
      review.generatedAt,
    'Before ' + span(review.before),
    'After ' + span(review.after),
    guidance(review),
    ...(review.context ? [review.context] : []),
    ...(review.nextCheck ? [review.nextCheck] : []),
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
    review.discussion
      ? 'SUMMARY:Check discussion evidence in Riscontro'
      : 'SUMMARY:Check release evidence in Riscontro',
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
  const panel = el('section', {
    class: 'release-result',
    'aria-label': review.discussion ? 'Discussion comparison' : 'Release comparison',
  });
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
        'riscontro-' +
          review.projectId +
          (review.discussion ? '-discussion-' : '-release-') +
          review.releaseDate +
          '.txt',
      ),
    );
    header.append(save);
  }
  panel.append(header);
  if (review.nextCheck)
    panel.append(
      el('div', { class: 'discussion-check' }, [
        el('strong', { text: 'Next check' }),
        el('span', { text: review.nextCheck }),
      ]),
    );
  if (review.context) panel.append(el('p', { class: 'notice', text: review.context }));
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
  panel.append(grid, el('p', { class: 'small', text: guidance(review) }));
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

async function comparison(api, report, chosen, days) {
  const project = report.project.id;
  const params = new URLSearchParams({ date: chosen, days });
  const review = await api(
    '/projects/' + encodeURIComponent(project) + '/release-review?' + params,
  );
  if (
    review.projectId !== project ||
    review.releaseDate !== chosen ||
    review.daysPerSide !== Number(days) ||
    review.demo !== report.demo ||
    !Array.isArray(review.rows) ||
    (review.followUpDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(review.followUpDate))
  )
    throw Error('Mismatched review.');
  return review;
}

export function releasePanel(report, helpers) {
  const { el, api } = helpers;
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
    run.disabled = true;
    output.replaceChildren(el('p', { text: 'Checking both periods…' }));
    try {
      const review = await comparison(api, report, chosen, days);
      if (request !== generation || !panel.isConnected) return;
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

function publicThread(url) {
  return (
    typeof url === 'string' &&
    (/^https:\/\/bsky\.app\/profile\/did:plc:[a-z2-7]{24}\/post\/[a-z0-9]{1,32}$/.test(url) ||
      /^https:\/\/news\.ycombinator\.com\/item\?id=[1-9]\d{0,15}$/.test(url) ||
      /^https:\/\/www\.linkedin\.com\/feed\/update\/urn:li:(?:activity|share|ugcPost):[1-9]\d{0,19}\/$/.test(
        url,
      ) ||
      /^https:\/\/mastodon\.social\/@[A-Za-z0-9_]{1,64}\/[1-9]\d{0,19}$/.test(url) ||
      /^https:\/\/dev\.to\/[a-zA-Z0-9_-]{1,64}\/[a-z0-9][a-z0-9-]{0,249}$/.test(url) ||
      /^https:\/\/stackoverflow\.com\/questions\/[1-9]\d{0,15}$/.test(url))
  );
}

function nextCheck(review) {
  const comparable = review.rows.filter((row) => row.absoluteChange !== null);
  if (!comparable.length)
    return review.followUpDate
      ? 'Wait for both periods to close. Use the reminder below to revisit the post.'
      : 'Check collection health and missing dates before comparing this discussion.';
  const rising = comparable.filter((row) => row.absoluteChange > 0);
  const downloads = rising.some((row) => ['npm.downloads', 'pypi.downloads'].includes(row.metric));
  const attention = rising.some(
    (row) => row.metric.endsWith('.pageviews') || row.metric === 'github.views',
  );
  if (downloads && attention)
    return 'Downloads and views both rose. Check release timing and automated installs before treating the increase as adoption.';
  if (downloads)
    return 'Downloads rose. Check package releases and automated installs, then look for sustained use in the next period.';
  if (attention)
    return 'Views rose. Check landing pages and installation instructions for questions raised in the discussion.';
  return 'Read the replies for concrete issues or requests. A useful discussion can leave little trace in traffic counts.';
}

export function discussionRow(post, demo, el, button, project) {
  const actions = el('div', { class: 'discussion-actions' });
  if (!demo && publicThread(post.url))
    actions.append(
      el('a', {
        href: post.url,
        rel: 'noopener noreferrer',
        target: '_blank',
        referrerpolicy: 'no-referrer',
        text: post.needsAnswer ? 'Check question ↗' : 'Open original ↗',
      }),
    );

  if (button) actions.append(button);
  const [network, match, ...details] = post.title.split(' · ');
  const source = details.pop();
  return el('article', { class: 'discussion-row' }, [
    el('div', {}, [
      ...(project ? [el('div', { class: 'inbox-project', text: project })] : []),
      el('strong', { text: [network, match].filter(Boolean).join(' · ') }),
      el('div', {
        class: 'release-meta',
        text: [post.date + ' UTC', post.resourceId, source].filter(Boolean).join(' · '),
      }),
      el(
        'div',
        { class: 'discussion-counts' },
        details.map((text) =>
          el('span', {
            text,
            class: post.needsAnswer && text === 'No answers' ? 'needs-answer' : '',
          }),
        ),
      ),
    ]),
    actions,
  ]);
}

export function discussionPanel(report, helpers, saved, selected) {
  const posts = report.annotations.filter(
    (a) => a.kind === 'note' && String(a.id).startsWith('mention:' + report.project.id + ':'),
  );
  if (!posts.length) return null;
  if (selected) {
    const i = posts.findIndex((p) => p.id === selected);
    if (i > 0) posts.unshift(...posts.splice(i, 1));
  }
  const { el, api } = helpers;
  const panel = el('section', {
    class: 'release-panel discussion-panel',
    'aria-label': 'Public discussions',
  });
  const header = el('div', { class: 'release-heading' }, [
    el('h3', { text: 'Public discussions' }),
    el('span', { class: 'badge', text: posts.length + ' tracked' }),
  ]);
  panel.append(
    header,
    el('p', {
      class: 'small',
      text: 'Partial coverage for the selected dates. Engagement counts reflect the last saved result.',
    }),
  );
  let generation = 0,
    shown = 0;
  const unanswered = posts.filter((p) => p.needsAnswer === true);
  let visible = posts;
  if (unanswered.length) {
    const filter = el('button', {
      class: 'button secondary question-filter',
      type: 'button',
      'aria-pressed': 'false',
      text: 'Show unanswered only (' + unanswered.length + ')',
    });
    filter.addEventListener('click', () => {
      const active = filter.getAttribute('aria-pressed') !== 'true';
      filter.setAttribute('aria-pressed', String(active));
      filter.textContent = active
        ? 'Show all discussions'
        : 'Show unanswered only (' + unanswered.length + ')';
      visible = active ? unanswered : posts;
      generation++;
      output.replaceChildren();
      shown = 0;
      list.replaceChildren();
      show();
    });
    panel.append(
      el('div', { class: 'question-reminder' }, [
        el('div', {}, [
          el('strong', { text: 'Questions with no answers · ' + unanswered.length }),
          el('p', {
            text: 'Check for a newer reply before offering help. Repeated questions can point to missing documentation.',
          }),
        ]),
        ...(unanswered.length === posts.length ? [] : [filter]),
      ]),
    );
  }
  const list = el('div');
  const more = el('button', { class: 'button secondary', text: 'Show more discussions' });
  const output = el('div', { 'aria-live': 'polite', tabindex: '-1' });
  const controls = el('div', { class: 'release-controls' });
  const duration = el(
    'select',
    {},
    [7, 14, 28].map((days) => el('option', { value: days, text: days + ' days' })),
  );
  controls.append(el('label', {}, ['Days before and after the post', duration]));
  duration.addEventListener('change', () => {
    generation++;
    output.replaceChildren();
  });
  if (!saved) panel.append(controls);
  async function compare(post) {
    const current = ++generation;
    output.replaceChildren(el('p', { text: 'Checking daily counts around ' + post.date + '…' }));
    try {
      const review = await comparison(api, report, post.date, duration.value);
      if (current !== generation || !panel.isConnected) return;
      const nearby = report.annotations.filter(
        (a) => a.kind === 'release' && a.date >= review.before.from && a.date <= review.after.to,
      );
      const context = nearby.length
        ? 'A release on ' +
          nearby[0].date +
          ' also falls within this comparison. Check the release review before drawing conclusions.'
        : null;
      output.replaceChildren(
        el('h4', { text: 'Activity around ' + post.date + ' · ' + post.title.split(' · ')[0] }),
        result({ ...review, discussion: true, context, nextCheck: nextCheck(review) }, helpers),
      );
    } catch {
      if (current !== generation) return;
      output.replaceChildren(
        el('p', {
          role: 'alert',
          text: 'Could not compare these dates. Try again or check collection health.',
        }),
      );
    }
    output.focus();
  }
  function show() {
    const next = visible.slice(shown, shown + 5);
    for (const post of next) {
      const button = saved
        ? null
        : el('button', { class: 'button secondary', text: 'Compare activity' });
      button?.addEventListener('click', () => compare(post));
      const row = discussionRow(post, report.demo, el, button);
      if (selected === post.id) row.classList.add('inbox-selected');
      list.append(row);
    }
    shown += next.length;
    more.hidden = shown >= visible.length;
  }
  more.addEventListener('click', show);
  panel.append(list, more, output);
  show();
  return panel;
}
