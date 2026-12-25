import { parsers } from 'prettier/plugins/yaml';

// Use the pinned formatter's YAML parser so comments, scripts and neighboring
// steps cannot supply an input for this checkout.
function field(mapping, name) {
  if (mapping?.type !== 'mapping' && mapping?.type !== 'flowMapping') return;
  const entries = mapping.children.filter(({ children: [key] }) => key.children[0]?.value === name);
  if (entries.length > 1) throw Error(`Duplicate workflow key: ${name}.`);
  return entries[0]?.children[1]?.children[0];
}

export function assertCheckoutCredentials(workflow, filename = 'workflow') {
  function visit(node) {
    const uses = field(node, 'uses');
    if (
      /^actions\/checkout@/i.test(uses?.value) &&
      field(field(node, 'with'), 'persist-credentials')?.value !== 'false'
    )
      throw Error(
        `${filename}:${uses.position.start.line} checkout requires persist-credentials: false.`,
      );
    for (const child of node.children ?? []) visit(child);
  }
  visit(parsers.yaml.parse(workflow));
}
