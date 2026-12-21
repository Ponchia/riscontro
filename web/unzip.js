// A small reader for ZIP files and the .xlsx sheets inside them. The browser and
// the CLI share it. The file never leaves the device and nothing in it is run.
const limits = { entries: 200, inflated: 24 * 1024 * 1024, rows: 20000, columns: 200 };
const unreadable = () => Error('This file could not be opened. Choose it exactly as downloaded.');

async function inflate(data, room) {
  const reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > room) {
      await reader.cancel();
      throw Error('This file is too large when opened. Export a shorter period.');
    }
    parts.push(value);
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

export const isZip = (bytes) =>
  bytes.length > 22 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;

/** Returns names and a reader. Only entries that are asked for get inflated. */
export function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  const last = Math.max(0, end - 65535);
  while (end >= last && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < last) throw unreadable();
  const entries = new Map();
  const total = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true),
    room = limits.inflated;
  if (total > limits.entries) throw Error('This archive has too many files.');
  try {
    for (let i = 0; i < total; i++) {
      if (view.getUint32(at, true) !== 0x02014b50) throw unreadable();
      const nameLength = view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      entries.set(name, {
        method: view.getUint16(at + 10, true),
        size: view.getUint32(at + 20, true),
        offset: view.getUint32(at + 42, true),
      });
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
  } catch {
    throw unreadable();
  }
  return {
    names: [...entries.keys()],
    async read(name) {
      const entry = entries.get(name);
      if (!entry) return;
      let data;
      try {
        const { method, size, offset } = entry;
        if (view.getUint32(offset, true) !== 0x04034b50) throw unreadable();
        const start =
          offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
        const packed = bytes.subarray(start, start + size);
        if (packed.length !== size || (method !== 0 && method !== 8)) throw unreadable();
        data = method ? await inflate(packed, room) : packed;
      } catch (error) {
        throw /too large/.test(error.message) ? error : unreadable();
      }
      room -= data.length;
      if (room < 0) throw Error('This file is too large when opened. Export a shorter period.');
      return data;
    },
  };
}

const named = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const text = (value) =>
  value.replace(/&(?:#(\d{1,7})|#x([0-9a-fA-F]{1,6})|(lt|gt|amp|quot|apos));/g, (_, d, x, n) => {
    if (n) return named[n];
    const code = d ? Number(d) : parseInt(x, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
/** Tag and the text after it. One pass, so a damaged file cannot stall the page. */
function* tags(xml) {
  let at = xml.indexOf('<');
  while (at >= 0) {
    const close = xml.indexOf('>', at);
    if (close < 0) return;
    const next = xml.indexOf('<', close);
    const tag = xml.slice(at + 1, close);
    const name = tag.split(/[\s/]/, tag[0] === '/' ? 2 : 1).join('/');
    yield [
      name.replace(/^(\/?)[^/:]*:/, '$1'),
      tag,
      xml.slice(close + 1, next < 0 ? undefined : next),
    ];
    at = next;
  }
}
const attribute = (tag, name) => {
  const start = tag.indexOf(' ' + name + '="');
  if (start < 0) return;
  const from = start + name.length + 3;
  return text(tag.slice(from, tag.indexOf('"', from)));
};
function column(reference) {
  let value = 0;
  for (const c of reference) {
    const code = c.charCodeAt(0) - 64;
    if (code < 1 || code > 26) break;
    value = value * 26 + code;
  }
  return value - 1;
}
function strings(xml) {
  const all = [];
  let current = '',
    skip = false;
  for (const [name, tag, after] of tags(xml)) {
    if (name === 'si') current = '';
    else if (name === 'rPh') skip = !tag.endsWith('/');
    else if (name === '/rPh') skip = false;
    else if (name === 't' && !skip) current += text(after);
    if (name === '/si' || (name === 'si' && tag.endsWith('/'))) all.push(current);
  }
  return all;
}
function grid(xml, shared) {
  const rows = [];
  let row, cell;
  for (const [name, tag, after] of tags(xml)) {
    if (name === 'row') {
      if (rows.length >= limits.rows) throw Error('This sheet has too many rows.');
      rows.push((row = []));
    } else if (name === 'c' && row) {
      const reference = attribute(tag, 'r');
      cell = {
        at: reference ? column(reference) : row.length,
        type: attribute(tag, 't') ?? 'n',
        value: '',
      };
      if (tag.endsWith('/')) cell = undefined;
    } else if ((name === 'v' || name === 't') && cell) cell.value += text(after);
    else if (name === '/c' && cell) {
      const { at, type, value } = cell;
      if (at >= 0 && at < limits.columns && value !== '') {
        while (row.length < at) row.push('');
        row[at] =
          type === 's' ? (shared[Number(value)] ?? '') : type === 'n' ? Number(value) : value;
      }
      cell = undefined;
    }
  }
  return rows;
}
/** Sheets in workbook order. Numbers stay numbers, everything else is text. */
export async function workbook(zip) {
  const read = async (name) => {
    const data = await zip.read(name);
    return data && new TextDecoder().decode(data);
  };
  const [book, links, shared] = [
    await read('xl/workbook.xml'),
    await read('xl/_rels/workbook.xml.rels'),
    await read('xl/sharedStrings.xml'),
  ];
  if (!book || !links) throw unreadable();
  const targets = new Map();
  for (const [name, tag] of tags(links))
    if (name === 'Relationship') targets.set(attribute(tag, 'Id'), attribute(tag, 'Target') ?? '');
  const words = shared ? strings(shared) : [];
  const sheets = [];
  for (const [name, tag] of tags(book)) {
    if (name !== 'sheet') continue;
    const target = targets.get(attribute(tag, 'r:id')) ?? '';
    const xml = await read(target.startsWith('/') ? target.slice(1) : 'xl/' + target);
    if (xml) sheets.push({ name: attribute(tag, 'name') ?? '', rows: grid(xml, words) });
  }
  return sheets;
}
