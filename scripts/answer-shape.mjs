/** Describes an answer without its contents: field names, kinds, and short states
 * such as "paid". Names, addresses, messages, amounts and IDs are never returned. */
const states = /^(?:status|state|type|object|event|mode|billing_reason|origin|payment_status)$/;
const plain = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;

function kind(value) {
  if (value === null) return 'null';
  if (typeof value !== 'string') return typeof value;
  if (!value) return 'empty';
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return 'date';
  if (/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(value))
    return /(?:Z|[+-]\d\d:?\d\d)$/.test(value) ? 'time with zone' : 'time without zone';
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return 'number in text';
  if (/^riscontro-test-[a-f0-9]{8}$/.test(value)) return 'test name';
  return 'text';
}
export function shape(answer, found = new Map()) {
  const note = (path, what) => found.set(path, (found.get(path) ?? new Set()).add(what));
  const walk = (value, path, key) => {
    if (Array.isArray(value)) {
      note(path, value.length ? 'list' : 'empty list');
      for (const entry of value) walk(entry, path + '[]', key);
    } else if (value !== null && typeof value === 'object') {
      for (const [name, entry] of Object.entries(value))
        // An ID or an address used as a name is content, not structure.
        walk(entry, path + '.' + (plain.test(name) ? name : '*'), name);
    } else if (states.test(key) && typeof value === 'string' && /^[A-Za-z_]{1,30}$/.test(value))
      note(path, '"' + value + '"');
    else note(path, kind(value));
  };
  walk(answer, '', '');
  return found;
}
export const lines = (found) =>
  [...found].map(([path, kinds]) => (path || '.') + ': ' + [...kinds].sort().join(' | ')).sort();
