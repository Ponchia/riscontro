import { publicPostLink } from './linkedin-link.js';

// Only keep canonical rows in memory for the lifetime of this inbox view.
// No input has a name, even a native form submission cannot put it in a URL.
export function linkedinDraft(el, download, catalog, selected) {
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
    placeholder: 'https://www.linkedin.com/posts/…',
  });
  const date = el('input', { type: 'date', required: '' });
  const kind = el('select', {}, [option('mention', 'Mention'), option('promotion', 'Promotion')]);
  const counter = () =>
    el('input', {
      type: 'text',
      inputmode: 'numeric',
      pattern: '[0-9]{1,16}',
      title: 'Enter a whole number or leave blank.',
      placeholder: 'Unknown',
    });
  const comments = counter(),
    reactions = counter();
  const confirm = el('input', { type: 'checkbox', required: '' });
  const message = el('p', { role: 'status', class: 'small' });
  const add = button('Add to draft', 'submit');
  const save = button('Download LinkedIn JSON');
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
      'Move linkedin.json into the private .riscontro folder. Preview with the command below. Adjust the database path for a custom installation.',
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
    checkDate.hidden =
      !rows.size ||
      [...rows.values()].some((row) => row.comments === undefined && row.reactions === undefined);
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
        ' --source linkedin --input .riscontro/linkedin.json' +
        (observed.value ? ' --observed-on ' + observed.value : '') +
        (catalog.demo ? ' --db ' + demoPath : '')
      : '';
  }
  function renderRows() {
    list.replaceChildren();
    for (const row of rows.values()) {
      const remove = button('Remove');
      const identifier = row.url.slice(row.url.lastIndexOf(':') + 1, -1);
      const description = row.date + ' · ' + row.kind + ' · ' + identifier;
      remove.setAttribute('aria-label', 'Remove ' + description);
      remove.addEventListener('click', () => {
        rows.delete(row.url);
        render();
        link.focus();
      });
      const counts = [];
      if (row.comments !== undefined) counts.push(row.comments + ' comments');
      if (row.reactions !== undefined) counts.push(row.reactions + ' reactions');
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
    download(new Blob([data], { type: 'application/json' }), 'linkedin.json');
  });
  const form = el('form', { autocomplete: 'off', 'aria-label': 'LinkedIn draft' }, [
    hint(
      'Only add public posts you have checked. Nothing is sent to LinkedIn or saved to the dashboard. Download before filtering, refreshing or leaving this view.',
    ),
    el('div', { class: 'inbox-filters' }, [label('Project', project), label('Resource', resource)]),
    el('div', { class: 'inbox-filters' }, [label('Public post link', link)]),
    el('div', { class: 'inbox-filters' }, [
      label('Published (UTC)', date),
      label('Type', kind),
      label('Comments', comments),
      label('Reactions', reactions),
    ]),
    el('label', { class: 'linkedin-confirm' }, [confirm, 'I checked that this post is public.']),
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
    const url = publicPostLink(link.value);
    if (!url) return problem(link, 'Paste a LinkedIn feed update or public activity post link.');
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
    for (const input of [comments, reactions])
      if (input.value && !Number.isSafeInteger(Number(input.value)))
        return problem(input, 'Enter a smaller whole number or leave it blank.');
    rows.set(url, {
      visibility: 'PUBLIC',
      url,
      date: date.value,
      kind: kind.value,
      ...(comments.value && { comments: Number(comments.value) }),
      ...(reactions.value && { reactions: Number(reactions.value) }),
    });
    for (const field of [link, comments, reactions, date]) field.value = '';
    kind.value = 'mention';
    confirm.checked = false;
    render();
    link.focus();
  });
  link.addEventListener('input', () => {
    confirm.checked = false;
  });
  render();
  return form;
}
