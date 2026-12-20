import { maxRequests, maxSearches, plc, tagName, stackTag, devTag } from './watch-rules.js';

const modes = [
  { source: 'hacker-news', label: 'Hacker News · link' },
  { source: 'bluesky', label: 'Bluesky · link' },
  { source: 'bluesky', label: 'Bluesky · hashtag', rule: tagName, example: 'ExampleLib' },
  { source: 'bluesky', label: 'Bluesky · account mention', rule: plc, example: 'did:plc:…' },
  { source: 'mastodon', label: 'mastodon.social · hashtag', rule: tagName, example: 'ExampleLib' },
  { source: 'devto', label: 'DEV · tag', rule: devTag, example: 'javascript' },
  { source: 'stack-overflow', label: 'Stack Overflow · tag', rule: stackTag, example: 'c++' },
];

function modeKind(mode) {
  return mode.rule === plc ? 'account' : mode.rule ? 'tag' : 'link';
}

function rowFor(search, mode, term) {
  const { project, resource, source } = search;
  // Mastodon folds case before building its URL. Bluesky keeps the typed tag.
  const key = JSON.stringify([
    source,
    modeKind(mode),
    source === 'mastodon' ? term.toLowerCase() : term,
  ]);
  return { search, key, description: [project, resource, mode.label, term].join(' · ') };
}

const requestKeys = (rows) => new Set(rows.map((r) => r.key));
const fileLimit = 64 * 1024;
function onlyFields(value, allowed) {
  return (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => allowed.includes(key))
  );
}

// Validate the whole local file before changing the draft. Never turn
// unknown query options into broader searches or drop private ignore rules.
function readDraft(data, catalog) {
  if (
    !onlyFields(data, ['searches', 'maxRequests', 'ignore']) ||
    !Number.isInteger(data.maxRequests) ||
    data.maxRequests < 1 ||
    data.maxRequests > maxRequests ||
    !Array.isArray(data.searches) ||
    !data.searches.length ||
    data.searches.length > maxSearches
  )
    return;
  const rows = [];
  for (const entry of data.searches) {
    if (!onlyFields(entry, ['project', 'resource', 'source', 'tag', 'account'])) return;
    const project = catalog.projects.find((p) => p.id === entry.project);
    const resource = project?.resources.find((r) => r.id === entry.resource);
    if (!resource || (entry.tag !== undefined && entry.account !== undefined)) return;
    const kind = entry.tag !== undefined ? 'tag' : entry.account !== undefined ? 'account' : 'link';
    const mode = modes.find((m) => m.source === entry.source && modeKind(m) === kind);
    if (!mode || (!mode.rule && !resource.linkAllowed)) return;
    const term = mode.rule ? entry[kind] : catalog.links[entry.resource];
    if (typeof term !== 'string' || (mode.rule && !mode.rule.test(term))) return;
    const row = rowFor(entry, mode, term);
    if (rows.some((r) => r.key === row.key && r.search.project === entry.project)) return;
    rows.push(row);
  }
  if (requestKeys(rows).size > data.maxRequests) return;
  const { ignore = [] } = data;
  if (!Array.isArray(ignore) || ignore.length > 500 || new Set(ignore).size !== ignore.length)
    return;
  for (const id of ignore) {
    const match =
      typeof id === 'string' && /^mention:([a-z][a-z0-9_-]{0,63}):[a-f0-9]{64}$/.exec(id);
    if (!match || !rows.some((r) => r.search.project === match[1])) return;
  }
  return { rows, ignore, limit: data.maxRequests };
}

// Drafts live only in this view. No form field has a name or submits a query.
export function watchDraft(el, download, catalog, selected) {
  const hint = (text) => el('p', { class: 'small muted', text });
  if (!catalog.projects.length)
    return hint(
      'No active resources. Enable a resource mapped to a project today to prepare a watchlist.',
    );
  const option = (value, text) => el('option', { value, text });
  const field = (title, input) => el('label', {}, [title, input]);
  const button = (text, type = 'button') => el('button', { class: 'button secondary', type, text });
  const project = el(
    'select',
    {},
    catalog.projects.map((p) => option(p.id, p.label + ' · ' + p.id)),
  );
  if (catalog.projects.some((p) => p.id === selected)) project.value = selected;
  const resource = el('select');
  const mode = el('select');
  const query = el('input', { type: 'text', spellcheck: 'false' });
  const queryLabel = el('span');
  const input = field(queryLabel, query);
  const target = el('p', { class: 'small watch-target' });
  const add = button('Add search', 'submit');
  const message = el('p', { role: 'status', class: 'small' });
  const list = el('ol', { 'aria-label': 'Planned searches' });
  const totals = el('strong', { 'aria-live': 'polite' });
  const save = button('Download watchlist');
  const budget = el('select');
  const budgetField = el('div', { class: 'inbox-filters' }, [
    field('Provider request limit', budget),
  ]);
  const confirm = el('input', { type: 'checkbox' });
  const stack = hint(
    'Live Stack Overflow searches also need --quota-root DIR shared by installations on the same public IP.',
  );
  const db =
    catalog.name === 'Riscontro / evidence-first portfolio · SYNTHETIC'
      ? '.riscontro/demo-evidence.db'
      : '.riscontro/demo.db';
  const next = el('div', {}, [
    list,
    budgetField,
    el('label', { class: 'post-confirm' }, [
      confirm,
      'I reviewed these search terms for public use.',
    ]),
    save,
    hint(
      'Move watch.json into .riscontro/ and check the plan offline. Adjust the database path for your installation.',
    ),
    el('code', {
      text:
        'node dist/cli.js mentions-watch --input .riscontro/watch.json' +
        (catalog.demo ? ' --db ' + db : ''),
    }),
    hint(
      catalog.demo
        ? 'Demo data supports offline planning only.'
        : 'Only --fetch contacts providers. Add --changes for details. Review results before using --apply.',
    ),
    stack,
    ...(catalog.demo
      ? []
      : [
          hint(
            'For automatic monitoring, plan the local job below. After checking it, append --apply --fetch --interval-hours 6. Keep the process running. Stack Overflow requires a shared --quota-root DIR for live checks.',
          ),
          el('code', {
            text: 'node dist/cli.js monitor --input .riscontro/watch.json --archive .riscontro/reviews',
          }),
        ]),
  ]);
  const rows = [];
  let savedLimit,
    ignore = [];
  const file = el('input', { type: 'file', accept: '.json,application/json' });
  const open = field('Open an existing watch.json', file);
  open.className = 'watch-open';
  const selectedMode = () => modes[Number(mode.value)];
  let lastMode;
  function showTarget() {
    const m = selectedMode();
    const account = m.rule === plc;
    input.hidden = !m.rule;
    query.disabled = !m.rule;
    if (lastMode !== m) query.value = '';
    lastMode = m;
    queryLabel.textContent = account ? 'Bluesky DID' : 'Tag';
    query.placeholder = m.example ?? '';
    target.textContent = !m.rule
      ? 'Link to search for · ' + catalog.links[resource.value]
      : account
        ? 'Use a public account’s stable did:plc identifier.'
        : m.rule === tagName
          ? 'Start with a letter. Use up to 48 letters, digits or underscores, without #.'
          : m.rule === devTag
            ? 'Use up to 30 lowercase letters or digits.'
            : 'Enter one lowercase Stack Overflow tag, up to 35 characters.';
    message.textContent = '';
  }
  const current = () => catalog.projects.find((p) => p.id === project.value);
  function refreshModes() {
    const link = current().resources.find((r) => r.id === resource.value).linkAllowed;
    const previous = mode.value;
    mode.replaceChildren(...modes.flatMap((m, i) => (link || m.rule ? [option(i, m.label)] : [])));
    if ([...mode.options].some((o) => o.value === previous)) mode.value = previous;
    showTarget();
  }
  function refreshResources() {
    resource.replaceChildren(...current().resources.map((r) => option(r.id, r.id)));
    refreshModes();
  }
  project.addEventListener('change', refreshResources);
  resource.addEventListener('change', refreshModes);
  mode.addEventListener('change', showTarget);
  refreshResources();
  const requests = () => requestKeys(rows);
  function render() {
    const cost = requests().size;
    if (!rows.length) savedLimit = undefined;
    budgetField.hidden = !savedLimit;
    if (savedLimit) {
      budget.replaceChildren(
        ...Array.from({ length: maxRequests - cost + 1 }, (_, i) =>
          option(cost + i, String(cost + i)),
        ),
      );
      budget.value = String(savedLimit);
    }
    totals.textContent =
      rows.length +
      ' / ' +
      maxSearches +
      ' searches · ' +
      cost +
      ' / ' +
      (savedLimit ?? maxRequests) +
      ' provider requests per run' +
      (ignore.length ? ' · Ignored posts ' + ignore.length : '');
    open.hidden = rows.length > 0;
    next.hidden = !rows.length;
    stack.hidden = catalog.demo || !rows.some((r) => r.search.source === 'stack-overflow');
    confirm.checked = false;
    save.disabled = true;
    add.disabled = rows.length >= maxSearches;
    list.replaceChildren(
      ...rows.map((row, index) => {
        const remove = button('Remove');
        remove.setAttribute('aria-label', 'Remove ' + row.description);
        remove.addEventListener('click', () => {
          const projectId = row.search.project;
          if (
            ignore.some((id) => id.startsWith('mention:' + projectId + ':')) &&
            !rows.some((other) => other !== row && other.search.project === projectId)
          ) {
            message.textContent =
              'This project has ignored posts. Add another search for it before removing its last search.';
            return;
          }
          rows.splice(index, 1);
          render();
          message.textContent = 'Search removed.';
          (list.querySelectorAll('button')[index] ?? add).focus();
        });
        return el('li', {}, [el('span', { text: row.description }), remove]);
      }),
    );
  }
  const form = el(
    'form',
    {
      class: 'post-draft watch-draft',
      autocomplete: 'off',
      'aria-label': 'Public search watchlist',
    },
    [
      hint(
        'Prepare a private file for SQLite. Searches stay in this tab. Download before filtering or leaving. A live run discloses each selected link, tag or account to its provider.',
      ),
      open,
      el('div', { class: 'inbox-filters' }, [
        field('Project', project),
        field('Resource', resource),
      ]),
      el('div', { class: 'inbox-filters' }, [field('Match', mode), input]),
      target,
      add,
      message,
      totals,
      next,
    ],
  );
  budget.addEventListener('change', () => {
    savedLimit = Number(budget.value);
    render();
    message.textContent = 'Review the new limit before downloading.';
  });
  file.addEventListener('change', async () => {
    const chosen = file.files[0];
    if (!chosen || rows.length) return;
    file.disabled = add.disabled = true;
    try {
      if (chosen.size > fileLimit) throw Error();
      const saved = readDraft(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await chosen.arrayBuffer())),
        catalog,
      );
      if (!saved) throw Error();
      rows.push(...saved.rows);
      ignore = saved.ignore;
      savedLimit = saved.limit;
      message.textContent = 'Loaded privately. Review the current targets before downloading.';
    } catch {
      message.textContent =
        'Could not open this file. Check the 64 KiB limit, search terms, project mappings, request budget and ignore IDs.';
    } finally {
      file.value = '';
      file.disabled = false;
      render();
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (add.disabled) return;
    const m = selectedMode();
    const term = m.rule ? query.value.trim() : catalog.links[resource.value];
    if (m.rule && !m.rule.test(term)) {
      message.textContent = 'Check the search term. ' + target.textContent;
      query.focus();
      return;
    }
    const search = { project: project.value, resource: resource.value, source: m.source };
    if (m.rule) search[modeKind(m)] = term;
    const row = rowFor(search, m, term);
    const { key } = row;
    if (rows.some((r) => r.key === key && r.search.project === search.project)) {
      message.textContent =
        'Already planned for this project. Remove the earlier search to change its resource.';
      return;
    }
    const shared = requests().has(key);
    if (!shared && requests().size >= (savedLimit ?? maxRequests)) {
      message.textContent =
        'The ' +
        (savedLimit ?? maxRequests) +
        '-request limit is full. ' +
        (savedLimit && savedLimit < maxRequests
          ? 'Adjust the provider request limit below or remove a search.'
          : 'Remove a search or split this into separate files.');
      return;
    }
    rows.push(row);
    render();
    list.scrollTop = list.scrollHeight;
    message.textContent = add.disabled
      ? '100 searches planned. Download or remove a search.'
      : shared
        ? 'Added. This search shares an existing request.'
        : 'Added to watchlist.';
  });
  confirm.addEventListener('change', () => {
    save.disabled = !confirm.checked;
  });
  save.addEventListener('click', () => {
    if (!rows.length || !confirm.checked) return;
    const data = {
      maxRequests: savedLimit ?? requests().size,
      searches: rows.map((row) => row.search),
      ...(ignore.length ? { ignore } : {}),
    };
    let encoded = JSON.stringify(data, null, 2) + '\n';
    if (encoded.length > fileLimit) encoded = JSON.stringify(data);
    if (encoded.length > fileLimit) {
      message.textContent = 'This watchlist exceeds 64 KiB. Remove a search before downloading.';
      return;
    }
    download(new Blob([encoded], { type: 'application/json' }), 'watch.json');
  });
  render();
  return form;
}
