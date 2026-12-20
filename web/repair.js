// Bit zero is Monday. Unreported days stay blank, even in a wholly missing week.
export function missingDates({ row, prior, recent }) {
  if (!row.repairable) return [];
  const gaps = [];
  for (const { week, p } of [...prior.values, ...recent.values]) {
    if (week.closed || p?.provisional || p?.days === 7) continue;
    if (p && !Number.isInteger(p.mask)) continue;
    for (let i = 0; i < 7; i++) {
      if (((p?.mask ?? 0) & (1 << i)) === 0)
        gaps.push(new Date(Date.parse(week.from) + i * 86400000).toISOString().slice(0, 10));
    }
  }
  return gaps;
}
const header = 'date,source,metric,count,tag';
export function missingCsv(row, dates) {
  return (
    [header, ...dates.map((day) => [day, row.source, row.metric, '', row.tag].join(','))].join(
      '\r\n',
    ) + '\r\n'
  );
}
function count(text) {
  if (!/^\d+$/.test(text) || Number(text) > 1e12)
    throw Error('Use whole counts from 0 to 1,000,000,000,000 or leave the reading blank.');
  return Number(text);
}
// Only accept this exact series and dates that were missing in this view.
export function readMissingCsv(raw, row, dates) {
  const [first, ...lines] = raw
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/);
  const fields = (line) => line.split(',').map((s) => s.trim().replace(/^"([^"]*)"$/, '$1'));
  if (fields(first).join(',') !== header)
    throw Error('Keep the five columns from the missing dates template.');
  const available = new Set(dates);
  const draft = new Map();
  for (const line of lines) {
    if (!line.trim()) continue;
    const values = fields(line);
    const [day, source, metric, n, tag] = values;
    if (
      values.length !== 5 ||
      source !== row.source ||
      metric !== row.metric ||
      tag !== row.tag ||
      !available.delete(day)
    )
      throw Error('Use each missing date once and keep the original measure and tag.');
    if (n !== '') draft.set(day, count(n));
  }
  if (!draft.size) throw Error('Enter at least one confirmed count in the template.');
  return draft;
}

export function repairTools({ el, hint, field, button, form, download, api, refresh }) {
  return function repair(parent, report, label) {
    const { row } = report;
    if (!row.repairable) return;
    const missing = [...report.prior.values, ...report.recent.values].reduce(
      (n, { week, p }) => n + (week.closed || p?.provisional ? 0 : 7 - (p?.days ?? 0)),
      0,
    );
    if (!missing) return;
    const details = el('details', '', 'repair');
    const summary = el(
      'summary',
      (missing === 1 ? '1 missing date' : missing + ' missing dates') + ' · ' + label,
    );
    details.append(summary);
    parent.append(details);
    // Construct inputs only for an opened editor, even with 64 series.
    details.addEventListener('toggle', () => {
      if (!details.open || details.children.length > 1) return;
      const dates = missingDates(report);
      if (dates.length !== missing) {
        details.append(hint('Reload the report for the latest dates.'));
        return;
      }
      details.append(
        hint(
          'Leave unknown counts blank. Use zero only when confirmed. Saved dates stay unchanged.',
        ),
      );
      if (row.source === 'stripe')
        details.append(hint('Use the smallest unit of the displayed currency.'));
      const draft = new Map();
      const helper = el('details', '', 'repair-tools');
      helper.append(el('summary', 'Use a CSV instead'));
      details.append(helper);
      button(helper, 'Download missing dates', () =>
        download('riscontro-missing-' + row.metric + '.csv', missingCsv(row, dates), 'text/csv'),
      );
      const picker = field(helper, 'Completed template', 'gap-file', 'file', '', true);
      picker.accept = '.csv';
      picker.removeAttribute('name');
      const info = el('p', '', 'hint');
      info.setAttribute('role', 'status');
      const review = el('div');
      let version = 0;
      function invalidate() {
        version++;
        review.replaceChildren();
        info.textContent = draft.size + ' of ' + dates.length + ' entered';
      }
      const edit = form(details, 'Review missing readings', async () => {
        invalidate();
        if (!draft.size) throw Error('Enter a count for at least one missing date.');
        const rows = dates
          .filter((day) => draft.has(day))
          .map((day) => ({
            source: row.source,
            metric: row.metric,
            tag: row.tag,
            day,
            count: count(String(draft.get(day))),
          }));
        const generation = version;
        const plan = await api('repair', { rows });
        if (!details.isConnected || generation !== version) return;
        if (!plan.fingerprint)
          throw Error('Reopen the report and review the missing readings again.');
        const remaining = dates.length - rows.length;
        const heading = el('h3', rows.length + ' to add · ' + remaining + ' still missing');
        heading.tabIndex = -1;
        const list = el('div', '', 'preview-list');
        list.tabIndex = 0;
        for (const entry of rows)
          list.append(el('p', entry.day + ' · ' + entry.count.toLocaleString()));
        review.append(heading, list);
        button(
          review,
          'Save missing readings',
          async () => {
            if (generation !== version) return;
            const state = [
              ...parent.closest('.work-panel').querySelectorAll('.trend-controls select'),
            ].map((s) => [s.name, s.value, s.selectedOptions[0]?.textContent]);
            const result = await api('repair', { rows, confirm: plan.fingerprint });
            await refresh(state, result.saved, label);
          },
          '',
        );
        heading.focus();
      });
      const chunks = [];
      for (let i = 0; i < dates.length; i += 14) {
        const part = dates.slice(i, i + 14);
        chunks.push([String(i), part[0] + ' – ' + part.at(-1)]);
      }
      const page =
        chunks.length > 1 ? field(edit.f, 'Missing dates to edit', 'show', chunks) : null;
      const fields = el('div', '', 'repair-grid');
      edit.f.append(fields, info);
      edit.end();
      details.append(review);
      function render() {
        fields.replaceChildren();
        const start = Number(page?.value ?? 0);
        for (const day of dates.slice(start, start + 14)) {
          const input = field(fields, day, day, 'text', String(draft.get(day) ?? ''), true);
          input.inputMode = 'numeric';
          input.maxLength = 13;
          input.pattern = '[0-9]+';
          input.oninput = () => {
            if (input.value === '') draft.delete(day);
            else draft.set(day, input.value);
            invalidate();
          };
        }
      }
      if (page) page.onchange = render;
      picker.onchange = invalidate;
      button(helper, 'Load counts from template', async () => {
        const file = picker.files[0];
        if (!file || file.size > 131072) throw Error('Choose a completed template up to 128 KiB.');
        const before = version;
        const added = readMissingCsv(await file.text(), row, dates);
        if (version !== before || picker.files[0] !== file) return;
        for (const [d, n] of added)
          if (draft.has(d) && count(String(draft.get(d))) !== n)
            throw Error('The template disagrees with a count you entered. Check ' + d + '.');
        for (const [d, n] of added) draft.set(d, n);
        invalidate();
        render();
        helper.open = false;
      });
      render();
      invalidate();
    });
  };
}
