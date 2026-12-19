// Only emit plain, single shell arguments. The CLI still validates the full
// configuration. This page never contacts a registry or receives a token.
const sources = [
  [
    'package',
    'npm',
    /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/,
    214,
    'Use package or @scope/package in lowercase.',
  ],
  [
    'repository',
    'GitHub',
    /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/,
    160,
    'Use owner/repository without a URL.',
  ],
  [
    'pypi',
    'PyPI',
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    128,
    'Use a normalized lowercase name with hyphens.',
  ],
  [
    'dockerhub',
    'Docker Hub',
    /^[a-z0-9]+(?:[._-][a-z0-9]+)*\/[a-z0-9]+(?:[._-][a-z0-9]+)*$/,
    255,
    'Use namespace/image without a tag.',
  ],
];

export function setupPlan(values) {
  const project = values.project;
  if (!project || !/^[a-z][a-z0-9_-]{0,63}$/.test(project))
    return {
      field: 'project',
      error: 'Start with a lowercase project ID, up to 64 letters, digits, hyphens or underscores.',
    };
  const cli = 'npx --no-install riscontro';
  const init = [cli, 'init --project', project];
  const selected = [];
  for (const [field, label, pattern, limit, error] of sources) {
    const value = values[field];
    if (!value) continue;
    if (value.length > limit || !pattern.test(value)) return { field, error };
    init.push('--' + field, value);
    selected.push(label);
  }
  if (!selected.length) return { error: 'Add at least one public source.' };
  return {
    selected,
    setup: [init.join(' '), cli + ' validate', cli + ' plan'].join('\n'),
    collect: [cli + ' sync --ready-only', cli + ' channels ' + project, cli + ' serve'].join('\n'),
    daily: Boolean(values.package || values.pypi),
  };
}

function mount(root) {
  const fields = [...root.querySelectorAll('input')];
  for (const field of fields) {
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.autocapitalize = 'none';
  }
  const output = root.querySelector('[data-output]');
  const message = root.querySelector('[role=status]');
  function update() {
    const plan = setupPlan(
      Object.fromEntries(fields.map((input) => [input.id, input.value.trim()])),
    );
    for (const input of fields) {
      input.setAttribute('aria-invalid', String(input.id === plan.field && input.value !== ''));
    }
    output.hidden = Boolean(plan.error);
    root.querySelector('[data-init] code').textContent = plan.setup
      ? root.dataset.install + '\n' + plan.setup
      : '';
    root.querySelector('[data-collect] code').textContent = plan.collect ?? '';
    for (const button of output.querySelectorAll('.copy')) button.textContent = 'Copy';
    root.querySelector('[data-github]').hidden = !plan.selected?.includes('GitHub');
    message.textContent =
      plan.error ??
      plan.selected.join(' · ') +
        (plan.daily
          ? ' — daily downloads depend on available source history.'
          : ' — counters start on the collection date. Include today to see them.');
  }
  root.addEventListener('input', update);
  for (const button of root.querySelectorAll('[data-fill]')) {
    button.addEventListener('click', () => {
      const sample = button.dataset.fill === 'sample';
      for (const field of fields) field.value = sample ? (field.dataset.example ?? '') : '';
      update();
      if (!sample) fields[0].focus();
    });
  }
  update();
  root.hidden = false;
  document.getElementById('setup-example').hidden = true;
}

if (typeof document !== 'undefined') mount(document.getElementById('setup-builder'));
