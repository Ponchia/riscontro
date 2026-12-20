import { reviewedLink, metrics } from './reviewed-link.js';

const counter = (el) =>
  el('input', {
    type: 'text',
    inputmode: 'numeric',
    pattern: '[0-9]{1,16}',
    title: 'Enter a whole number or leave blank.',
    placeholder: 'Unknown',
  });

// Only keep canonical rows in memory for the lifetime of this inbox view.
// No input has a name, even a native form submission cannot put it in a URL.
export function postDraft(el, download, catalog, selected) {
  const button = (text, type = 'button') => el('button', { type, class: 'button secondary', text });
  const label = (text, input) => el('label', {}, [text, input]);
  const hint = (text) => el('p', { class: 'small muted', text });
  const option = (value, text) => el('option', { value, text });
  const project = el('select', { required: '' }, [
    option('', 'Choose a project'),
    ...catalog.projects.map(({ id, label }) => option(id, label + ' · ' + id)),
  ]);
  const resource = el('select', { required: '' });
  const bindings = () => catalog.projects.find((p) => p.id === project.value)?.resources ?? [];
  function updateResources() {
    const ids = [...new Set(bindings().map((b) => b.resource))];
    resource.replaceChildren(option('', 'Choose a resource'), ...ids.map((id) => option(id, id)));
    resource.disabled = !ids.length;
    if (ids.length === 1) resource.value = ids[0];
  }
  project.value = selected ?? '';
  project.addEventListener('change', updateResources);
  updateResources();

  const link = el('input', {
    type: 'url',
    required: '',
    spellcheck: 'false',
    placeholder: 'Paste a public post or video URL',
  });
  const date = el('input', { type: 'date', required: '' });
  const kind = el('select', {}, [option('mention', 'Mention'), option('promotion', 'Promotion')]);

  const source = el('span', { class: 'small post-source', 'aria-live': 'polite' });
  const counters = el('div', { class: 'inbox-filters' });
  const inputs = new Map();
  function detect() {
    const parsed = reviewedLink(link.value);
    source.textContent =
      parsed?.label ?? (link.value ? 'Check the link format' : 'LinkedIn, Reddit, X or YouTube');
    counters.replaceChildren();
    inputs.clear();
    if (parsed)
      for (const name of metrics[parsed.label]) {
        const field = counter(el);
        inputs.set(name.toLowerCase(), field);
        counters.append(label(name, field));
      }
    counters.hidden = !parsed;
    confirm.checked = false;
  }
  const confirm = el('input', { type: 'checkbox', required: '' });
  const message = el('p', { role: 'status', class: 'small' });
  const add = button('Add to draft', 'submit');
  const save = button('Download posts JSON');
  const list = el('ol', { 'aria-label': 'Draft posts' });
  const command = el('code');
  const observed = el('input', { type: 'date', max: new Date().toISOString().slice(0, 10) });
  const checkDate = el('div', {}, [
    el('div', { class: 'inbox-filters' }, [label('Counts checked (UTC, optional)', observed)]),
    hint(
      'Choose a day to compare and update existing counts. Use one check day for the whole file. Leave blank to add new posts only.',
    ),
  ]);
  observed.addEventListener('input', previewCommand);
  const next = el('div', {}, [
    list,
    save,
    hint(
      'Move posts.json into the private .riscontro folder. Preview with the command below. Adjust the database path for a custom installation.',
    ),
    checkDate,
    command,
    hint(
      'After review, add --only DISCUSSION_ID --apply to track one post. Keep the file private.',
    ),
  ]);
  const rows = new Map();
  const demoPath =
    catalog.name === 'Riscontro / evidence-first portfolio · SYNTHETIC'
      ? '.riscontro/demo-evidence.db'
      : '.riscontro/demo.db';
  function render() {
    project.disabled = rows.size > 0;
    resource.disabled = rows.size > 0 || !bindings().length;
    add.disabled = rows.size >= 100;
    next.hidden = !rows.size;
    // A changed batch needs a fresh decision about refreshing existing posts.
    observed.value = '';
    checkDate.hidden = !rows.size || [...rows.values()].some((row) => !savedCounts(row).length);
    observed.min = [...rows.values()].reduce(
      (latest, row) => (row.date > latest ? row.date : latest),
      '',
    );
    previewCommand();
    renderRows();
  }
  function previewCommand() {
    if (!observed.validity.valid) {
      command.textContent =
        'Choose a valid date from the latest publication day through today, or clear the check day.';
      return;
    }
    command.textContent = rows.size
      ? 'node dist/cli.js mentions ' +
        project.value +
        ' --resource ' +
        resource.value +
        ' --source reviewed --input .riscontro/posts.json' +
        (observed.value ? ' --observed-on ' + observed.value : '') +
        (catalog.demo ? ' --db ' + demoPath : '')
      : '';
  }
  function savedCounts(row) {
    return metrics[reviewedLink(row.url).label].flatMap((name) => {
      const field = name.toLowerCase();
      return row[field] === undefined ? [] : [row[field] + ' ' + field];
    });
  }
  function renderRows() {
    list.replaceChildren();
    for (const row of rows.values()) {
      const remove = button('Remove');
      const { id, label } = reviewedLink(row.url);
      const description = label + ' · ' + row.date + ' · ' + row.kind + ' · ' + id;
      remove.setAttribute('aria-label', 'Remove ' + description);
      remove.addEventListener('click', () => {
        rows.delete(row.url);
        render();
        link.focus();
      });
      const counts = savedCounts(row);
      list.append(
        el('li', {}, [el('span', { text: [description, ...counts].join(' · ') }), remove]),
      );
    }
    message.textContent =
      rows.size === 100
        ? 'Draft full. Download your 100 posts before starting another batch.'
        : rows.size === 1
          ? '1 post in draft.'
          : rows.size + ' posts in draft.';
  }
  save.addEventListener('click', () => {
    const data = JSON.stringify([...rows.values()], null, 2) + '\n';
    download(new Blob([data], { type: 'application/json' }), 'posts.json');
  });
  const form = el('form', { autocomplete: 'off', 'aria-label': 'Public post draft' }, [
    hint(
      'Use public links you have checked. Links stay in this tab. Download before filtering, refreshing or leaving this view.',
    ),
    el('div', { class: 'inbox-filters' }, [label('Project', project), label('Resource', resource)]),
    el('div', { class: 'inbox-filters' }, [label('Public post link', link)]),
    source,
    el('div', { class: 'inbox-filters' }, [label('Published (UTC)', date), label('Type', kind)]),
    counters,
    el('label', { class: 'post-confirm' }, [confirm, 'I checked that this post is public.']),
    add,
    message,
    next,
  ]);
  function problem(field, text) {
    message.textContent = text;
    field.focus();
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (add.disabled) return;
    const url = reviewedLink(link.value)?.url;
    if (!url)
      return problem(link, 'Paste a LinkedIn, Reddit, X or YouTube link to a single public post.');
    if (rows.has(url))
      return problem(link, 'Already in this draft. Remove the earlier entry to replace it.');
    if (date.value > new Date().toISOString().slice(0, 10))
      return problem(date, 'Use the original publication day, today or earlier.');
    if (
      !bindings().some(
        (b) =>
          b.resource === resource.value &&
          (!b.effectiveFrom || date.value >= b.effectiveFrom) &&
          (!b.effectiveTo || date.value <= b.effectiveTo),
      )
    )
      return problem(date, 'The resource was not mapped to this project on that date.');
    for (const input of inputs.values())
      if (input.value && !Number.isSafeInteger(Number(input.value)))
        return problem(input, 'Enter a smaller whole number or leave it blank.');
    rows.set(url, {
      visibility: 'PUBLIC',
      url,
      date: date.value,
      kind: kind.value,
      ...Object.fromEntries(
        [...inputs]
          .filter(([, field]) => field.value)
          .map(([field, input]) => [field, Number(input.value)]),
      ),
    });
    link.value = '';
    date.value = '';
    kind.value = 'mention';
    detect();
    render();
    link.focus();
  });
  link.addEventListener('input', detect);
  detect();
  render();
  return form;
}

// Reuse only the saved identity. Each new observation needs a fresh reading.
export function recheckDraft(el, download, post, today) {
  const { earliest, counts } = post.recheck;
  const { label } = reviewedLink(post.url);
  const fields = el('div', { class: 'inbox-filters' });
  const entries = metrics[label].map((name) => {
    const input = counter(el);
    const previous = counts[name];
    const hint = el('span', { class: 'small baseline' });
    input.required = previous !== undefined;
    input.placeholder = input.required ? 'Required' : 'Optional';
    fields.append(el('label', {}, [name, input, hint]));
    return { name, input, hint, previous };
  });
  const checked = el('input', {
    type: 'date',
    min: earliest,
    max: today,
    value: today,
    required: '',
  });
  fields.append(
    el('label', {}, [
      'Counts checked (UTC)',
      checked,
      el('span', { class: 'small baseline', text: 'From ' + earliest }),
    ]),
  );
  const confirm = el('input', { type: 'checkbox', required: '' });
  const message = el('p', { class: 'small', role: 'status' });
  const save = el('button', {
    type: 'submit',
    class: 'button secondary',
    text: 'Download count update',
  });
  const command = el('code');
  const next = el('div', {}, [
    el('p', {
      class: 'small',
      text: 'Move the downloaded file to .riscontro/ and preview it. Adjust the database path if needed.',
    }),
    command,
    el('p', {
      class: 'small',
      text: 'Check the preview against your current data. Add --apply to save this one update.',
    }),
  ]);
  const form = el(
    'form',
    { class: 'post-draft', autocomplete: 'off', 'aria-label': 'Check saved post counts' },
    [
      el('p', {
        class: 'small',
        text: 'Open the original post and enter fresh counts. Include every previously saved count, even zero.',
      }),
      fields,
      el('label', { class: 'post-confirm' }, [
        confirm,
        'I checked that this post is still public.',
      ]),
      save,
      message,
      next,
    ],
  );
  function read() {
    next.hidden = true;
    const values = {};
    let valid = true;
    for (const { name, input, previous, hint } of entries) {
      const current = Number(input.value);
      input.setCustomValidity(
        Number.isSafeInteger(current) ? '' : 'Enter a whole number within range.',
      );
      hint.textContent = previous === undefined ? 'No earlier count' : 'Saved ' + previous;
      if (!input.validity.valid) valid = false;
      if (!input.value || !input.validity.valid) continue;
      values[name.toLowerCase()] = current;
      if (previous !== undefined) {
        const delta = current - previous;
        hint.textContent += ' · ' + (delta === 0 ? 'Unchanged' : (delta > 0 ? '+' : '') + delta);
      }
    }
    message.textContent = !valid
      ? 'Enter all previous counters as whole numbers.'
      : !Object.keys(values).length
        ? 'Enter at least one count.'
        : !checked.validity.valid
          ? 'Choose a check date from ' + earliest + ' through ' + today + '.'
          : '';
    save.disabled = Boolean(message.textContent) || !confirm.checked;
    return values;
  }
  form.addEventListener('input', read);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = read();
    if (save.disabled) return;
    const row = {
      visibility: 'PUBLIC',
      url: post.url,
      date: post.date,
      kind: post.promotion ? 'promotion' : 'mention',
      ...values,
    };
    const file = 'post-' + post.id.slice(-12) + '-' + checked.value + '.json';
    download(new Blob([JSON.stringify([row], null, 2) + '\n'], { type: 'application/json' }), file);
    command.textContent =
      'node dist/cli.js mentions ' +
      post.projectId +
      ' --resource ' +
      post.resourceId +
      ' --source reviewed --input .riscontro/' +
      file +
      ' --observed-on ' +
      checked.value +
      ' --only ' +
      post.id;
    next.hidden = false;
    message.textContent = 'Prepared ' + file + '.';
  });
  read();
  return form;
}
