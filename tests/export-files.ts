import { deflateRawSync } from 'node:zlib';
import type { Cell } from '../web/unzip.js';

// Synthetic files in the documented layouts. No real account is used.
export function zip(files: Record<string, string | Uint8Array>) {
  const parts: Buffer[] = [],
    central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, directory, end]));
}
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
export function sheet(sheets: Record<string, Cell[][]>) {
  const shared: string[] = [];
  const files: Record<string, string> = {};
  const names = Object.keys(sheets);
  names.forEach((name, n) => {
    const rows = sheets[name]!.map(
      (row, r) =>
        `<row r="${r + 1}">` +
        row
          .map((cell, c) => {
            if (cell === '') return '';
            const at = String.fromCharCode(65 + c) + (r + 1);
            if (typeof cell === 'number') return `<c r="${at}"><v>${cell}</v></c>`;
            return `<c r="${at}" t="s"><v>${shared.push(cell) - 1}</v></c>`;
          })
          .join('') +
        '</row>',
    );
    files[`xl/worksheets/sheet${n + 1}.xml`] =
      `<worksheet><sheetData>${rows.join('')}</sheetData></worksheet>`;
  });
  files['xl/workbook.xml'] =
    '<workbook><sheets>' +
    names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
    '</sheets></workbook>';
  files['xl/_rels/workbook.xml.rels'] =
    '<Relationships>' +
    names
      .map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join('') +
    '</Relationships>';
  files['xl/sharedStrings.xml'] =
    '<sst>' + shared.map((s) => `<si><t>${escape(s)}</t></si>`).join('') + '</sst>';
  return zip(files);
}
