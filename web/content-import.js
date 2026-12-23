// Turns the files platforms let people download into posts. Layouts were checked
// against public descriptions of each export on 2026-12-21. Anything unknown is
// shown to the owner as columns to match, never guessed silently.
import { columns, counts, contentRows, parseCsv } from './content-csv.js';
import { isZip, unzip, workbook } from './unzip.js';

const label = (value) =>
  String(value ?? '')
    .replace(/[\s\u00a0]+/g, ' ')
    .trim()
    .replace(/:$/, '')
    .toLowerCase();
const has = (names, value) => names.includes(label(value));

/* ---------- dates ---------- */
const months = new Map();
for (const language of ['en', 'it', 'de', 'fr', 'es', 'pt'])
  for (const month of ['long', 'short'])
    for (let i = 0; i < 12; i++) {
      const name = new Date(Date.UTC(2026, i, 15))
        .toLocaleDateString(language, { month, timeZone: 'UTC' })
        .toLowerCase()
        .replace(/\.$/, '');
      if (!months.has(name)) months.set(name, i + 1);
    }
const iso = (y, m, d) => {
  const value = new Date(Date.UTC(y, m - 1, d));
  if (value.getUTCMonth() !== m - 1 || value.getUTCDate() !== d) return;
  return value.toISOString().slice(0, 10);
};
const numeric = /(?<!\d)(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/g;
const clock = /\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?/gi;
/** 3/4/2026 is March or April. Only another date in the same file can settle it.
 * A caption may name a date or a version such as 1.2.10, so text never counts. */
export function dayFirst(cells) {
  let first, second;
  for (const cell of cells)
    if (
      typeof cell === 'string' &&
      cell.length < 200 &&
      !/[\p{L}\p{N}]/u.test(cell.replace(numeric, '').replace(clock, ''))
    )
      for (const [, a, mark, b] of cell.matchAll(numeric)) {
        if (Number(a) > 12 || mark === '.') first = true;
        if (Number(b) > 12) second = true;
      }
  return first === second ? undefined : !!first;
}
export function toDay(cell, order) {
  // Spreadsheets count days since 1899-12-30.
  if (typeof cell === 'number')
    return cell > 30000 && cell < 80000
      ? new Date(Date.UTC(1899, 11, 30) + Math.floor(cell) * 86400000).toISOString().slice(0, 10)
      : undefined;
  const value = String(cell ?? '').trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(value);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/.exec(value);
  if (m) {
    if (order === undefined)
      throw Error(
        'Dates such as ' +
          m[0] +
          ' can be read two ways. Export a longer period, or write them as YYYY-MM-DD.',
      );
    const year = m[4].length === 2 ? 2000 + +m[4] : +m[4];
    return order ? iso(year, +m[3], +m[1]) : iso(year, +m[1], +m[3]);
  }
  const words = value.toLowerCase().match(/\p{L}+|\d+/gu) ?? [];
  const month = words.map((w) => months.get(w)).find(Boolean);
  const year = words.find((w) => /^20\d{2}$/.test(w));
  const day = words.find((w) => /^\d{1,2}$/.test(w));
  return month && year && day ? iso(+year, month, +day) : undefined;
}

/** TikTok leaves out the year. A video's number holds the second it was made, so
 * the year is the one that puts the written day next to that moment. */
function posted(cell, url, order) {
  const id =
    /^https:\/\/(?:www\.)?tiktok\.com\/@[^/]+\/(?:video|photo)\/(\d{18,20})(?:[/?#]|$)/.exec(
      url,
    )?.[1];
  if (!id || typeof cell === 'number' || /\d{4}/.test(String(cell ?? '')))
    return toDay(cell, order);
  const made = Number(BigInt(id) >> 32n) * 1000;
  const year = new Date(made).getUTCFullYear();
  return [year - 1, year, year + 1]
    .map((y) => toDay(cell + ' ' + y, order))
    .find((day) => day && Math.abs(Date.parse(day) - made) < 3 * 86400000);
}

/* ---------- cells ---------- */
/** Blank stays unknown. Counts are whole, so 1.840 and 1,840 both mean 1840 here. */
function count(cell, where) {
  if (typeof cell === 'number' && Number.isSafeInteger(cell) && cell >= 0) return cell;
  const value = String(cell ?? '').trim();
  if (/^(?:[-–—]|n\/a)?$/i.test(value)) return;
  const plain = /^\d{1,3}(?:[.,'’ \u00a0\u202f]\d{3})+$/.test(value)
    ? value.replace(/\D/g, '')
    : value;
  if (!/^\d{1,12}$/.test(plain))
    throw Error(where + ' is not a whole number: ' + value.slice(0, 40));
  return Number(plain);
}
/** Captions often end with hashtags and credits. What comes first names the post. */
const caption = (value) => {
  const text = String(value ?? '');
  const lead = text.slice(0, Math.max(0, text.search(/(?:^|\s)#\p{L}/u))).trim();
  return lead.length >= 10 ? lead : text;
};
const hashtag = (value) =>
  /(?:^|\s)#(\p{L}[\p{L}\p{N}_]{1,39})/u.exec(String(value ?? ''))?.[1].toLowerCase();
const shorten = (value) => {
  const points = [
    ...String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim(),
  ];
  return points.length > 140 ? points.slice(0, 139).join('').trimEnd() + '…' : points.join('');
};
function link(value) {
  const url = URL.parse(String(value ?? '').trim());
  if (!url || !/^https?:$/.test(url.protocol)) return '';
  url.protocol = 'https:';
  return url.href.length <= 1000 ? url.href : '';
}
/** LinkedIn writes the same post in several ways. The number is what stays. */
function linkedin(value) {
  const url = link(value);
  const m = /(activity|share|ugcPost)(?:[-:]|%3A)(\d{10,25})/i.exec(url);
  if (!m) return { url, title: '' };
  const slug = /\/posts\/[^/_]+_(.+?)-(?:activity|share|ugcPost)-\d/.exec(url)?.[1] ?? '';
  let title = '';
  try {
    title = decodeURIComponent(slug).replace(/-+/g, ' ').trim();
  } catch {
    // A damaged address still identifies the post.
  }
  return {
    url: 'https://www.linkedin.com/feed/update/urn:li:' + m[1] + ':' + m[2] + '/',
    title: title && title[0].toUpperCase() + title.slice(1),
  };
}
const clean = (row) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined));
const heading = (rows, names) =>
  rows.findIndex((row) => names.every((n) => row.some((c) => has(n, c))));

/* ---------- known exports ---------- */
const words = {
  postUrl: ['post url', 'beitrags-url', 'url de la publicación', 'url da publicação'],
  publishDate: [
    'post publish date',
    'publish date',
    'veröffentlichungsdatum',
    'fecha de publicación',
  ],
  impressions: ['impressions', 'impressionen', 'impresiones', 'impressões', 'impressioni'],
  engagements: ['engagements', 'interaktionen', 'interacciones', 'interações', 'interazioni'],
};
function linkedinAccount(sheets, order) {
  for (const { rows } of sheets) {
    const top = heading(rows, [words.postUrl, words.publishDate]);
    if (top < 0) continue;
    // Two tables side by side: most engagements, and most impressions.
    const head = rows[top];
    const starts = head.flatMap((c, i) => (has(words.postUrl, c) ? [i] : []));
    const posts = new Map();
    starts.forEach((start, n) => {
      const end = starts[n + 1] ?? head.length;
      const place = (names) => {
        for (let i = start + 1; i < end; i++) if (has(names, head[i])) return i;
        return -1;
      };
      const at = {
        date: place(words.publishDate),
        views: place(words.impressions),
        engagements: place(words.engagements),
      };
      for (const row of rows.slice(top + 1)) {
        const { url, title } = linkedin(row[start]);
        if (!url) continue;
        const post = posts.get(url) ?? {
          date: toDay(row[at.date], order),
          platform: 'linkedin',
          title,
          url,
        };
        for (const key of ['views', 'engagements'])
          if (at[key] >= 0) post[key] ??= count(row[at[key]], 'LinkedIn ' + key);
        posts.set(url, post);
      }
    });
    if (posts.size) return { source: 'LinkedIn analytics', rows: [...posts.values()].map(clean) };
  }
}
function linkedinPost(sheets, order) {
  for (const { rows } of sheets) {
    const facts = new Map();
    for (const row of rows) {
      const name = label(row[0]);
      if (name && !facts.has(name)) facts.set(name, row[1]);
    }
    if (!facts.has('post url') || !facts.has('impressions')) continue;
    const { url, title } = linkedin(facts.get('post url'));
    const read = (name) => count(facts.get(name), 'LinkedIn ' + name);
    return {
      source: 'LinkedIn post analytics',
      rows: [
        clean({
          date: toDay(facts.get('post date'), order),
          platform: 'linkedin',
          title,
          url,
          views: read('impressions'),
          likes: read('reactions'),
          comments: read('comments'),
          shares: read('reposts'),
          clicks: read('link engagements'),
          engagements: read('social engagements'),
        }),
      ],
    };
  }
}
const tables = [
  {
    source: 'TikTok Studio',
    needs: [['video link'], ['post time'], ['total views']],
    date: ['post time'],
    title: ['video title'],
    url: ['video link'],
    views: ['total views'],
    likes: ['total likes'],
    comments: ['total comments'],
    shares: ['total shares'],
    format: () => 'video',
    caption: true,
    platform: () => 'tiktok',
  },
  {
    source: 'X analytics',
    needs: [['post text'], ['post link'], ['impressions']],
    date: ['date'],
    title: ['post text'],
    url: ['post link'],
    views: ['impressions'],
    likes: ['likes'],
    comments: ['replies'],
    shares: ['reposts'],
    clicks: ['url clicks'],
    engagements: ['engagements'],
    platform: () => 'x',
    // Replies reach a different audience and would lower what is usual.
    skip: (at) => (String(at('title')).startsWith('@') ? 'replies' : ''),
  },
  {
    source: 'YouTube Studio',
    needs: [['video title', 'videotitel', 'titolo video'], ['content'], ['views']],
    date: ['video publish time'],
    title: ['video title', 'videotitel', 'titolo video'],
    url: ['content'],
    views: ['views'],
    likes: ['likes'],
    comments: ['comments added', 'comments'],
    shares: ['shares'],
    format: () => 'video',
    platform: () => 'youtube',
    address: (id) => 'https://www.youtube.com/watch?v=' + id,
    skip: (at) => (/^[\w-]{11}$/.test(String(at('url'))) ? '' : 'summary lines'),
  },
  {
    source: 'Meta Business Suite',
    needs: [
      ['permalink', 'enlace permanente'],
      ['publish time', 'hora de publicación'],
    ],
    date: ['publish time', 'hora de publicación'],
    title: ['title', 'description', 'descripción'],
    url: ['permalink', 'enlace permanente'],
    format: ['post type', 'tipo de publicación'],
    views: ['views', 'visualizaciones', 'impressions'],
    likes: ['likes', 'reactions', 'me gusta'],
    comments: ['comments', 'comentarios'],
    shares: ['shares', 'veces que se ha compartido'],
    caption: true,
    platform: (url) =>
      /(?:^|\.)instagram\.com$/.test(new URL(url).hostname) ? 'instagram' : 'facebook',
  },
];
function table(rows, layout, order) {
  const top = heading(rows.slice(0, 20), layout.needs);
  if (top < 0) return;
  const head = rows[top].map(label);
  const places = {};
  for (const key of ['date', 'title', 'url', 'format', ...counts])
    if (Array.isArray(layout[key]))
      places[key] = layout[key].map((n) => head.indexOf(n)).filter((i) => i >= 0);
  if (!places.date?.length)
    throw Error(
      layout.source +
        ': the file has no publication dates. Add the publish time column and export again.',
    );
  const posts = new Map(),
    skipped = {};
  rows.slice(top + 1).forEach((row, i) => {
    const at = (key) =>
      places[key]?.map((n) => row[n]).find((c) => c !== undefined && c !== '') ?? '';
    if (!row.some((c) => c !== '')) return;
    const why = layout.skip?.(at);
    if (why) {
      skipped[why] = (skipped[why] ?? 0) + 1;
      return;
    }
    const where = 'Row ' + (top + i + 2) + ': ';
    const url = link(layout.address ? layout.address(at('url')) : at('url'));
    const post = {
      date: posted(at('date'), url, order),
      platform: url || layout.source.startsWith('X') ? layout.platform(url) : undefined,
      title: shorten(layout.caption ? caption(at('title')) : at('title')),
      url: url || undefined,
      topic: layout.caption ? hashtag(at('title')) : undefined,
      format: typeof layout.format === 'function' ? layout.format() : format(at('format')),
    };
    for (const key of counts) if (places[key]) post[key] = count(at(key), where + key);
    if (!post.platform || !post.date) throw Error(where + 'add a link and a publication date.');
    if (url && posts.has(url))
      throw Error(
        'The file lists a post more than once. Export lifetime totals, not daily values.',
      );
    posts.set(url || 'row' + i, clean(post));
  });
  return { source: layout.source, rows: [...posts.values()], skipped };
}
const format = (value) =>
  String(value)
    .toLowerCase()
    .replace(/^(?:instagram|ig|facebook)\s+|\s+de instagram$/g, '')
    .trim() || undefined;

/* ---------- any other table ---------- */
const guesses = {
  ...columns,
  date: [
    ...columns.date,
    'post time',
    'sent at',
    'sent',
    'publish date',
    'publish time',
    'created at',
    'datum',
    'data',
    'fecha',
  ],
  title: [
    ...columns.title,
    'video title',
    'video name',
    'post text',
    'description',
    'caption',
    'betreff',
    'oggetto',
    'titel',
    'titolo',
  ],
  url: [...columns.url, 'video link', 'post url', 'web url'],
  views: [
    ...columns.views,
    'video views',
    'total views',
    'unique opens',
    'total opens',
    'opened',
    'impressionen',
    'impressioni',
    'visualizzazioni',
    'aufrufe',
  ],
  likes: [...columns.likes, 'total likes'],
  comments: [...columns.comments, 'total comments', 'commenti', 'kommentare'],
  shares: [...columns.shares, 'total shares'],
  clicks: [...columns.clicks, 'unique clicks', 'total clicks', 'clicked'],
};
export const importFields = ['date', 'title', 'url', 'topic', 'format', ...counts];
function describe(rows) {
  const top = rows.findIndex((row) => row.filter((c) => String(c).trim()).length >= 2);
  if (top < 0 || rows.length < top + 2) return;
  const headers = rows[top].map((c) => String(c).trim());
  const guess = {};
  for (const key of importFields) {
    const at = (guesses[key] ?? [])
      .map((n) => headers.findIndex((h) => label(h) === n))
      .find((i) => i >= 0);
    if (at !== undefined) guess[key] = at;
  }
  return { top, headers, guess, example: rows[top + 1].map((c) => String(c ?? '').slice(0, 60)) };
}
function mapped(rows, { platform, columns: places }, order) {
  const { top } = describe(rows);
  if (!(places.date >= 0) || !(places.title >= 0 || places.url >= 0))
    throw Error('Choose the publication date, and a title or link.');
  const posts = [];
  rows.slice(top + 1).forEach((row, i) => {
    if (!row.some((c) => String(c).trim())) return;
    const at = (key) => (places[key] >= 0 ? row[places[key]] : undefined);
    const where = 'Row ' + (top + i + 2) + ': ';
    const url = platform === 'linkedin' ? linkedin(at('url')).url : link(at('url'));
    const date = posted(at('date'), url, order);
    if (!date) throw Error(where + 'the date needs a day, month and year.');
    const post = {
      date,
      platform,
      title: shorten(at('title')),
      url: url || undefined,
      topic: at('topic') ? shorten(at('topic')).slice(0, 60) : undefined,
      format: at('format') ? shorten(at('format')).slice(0, 40) : undefined,
    };
    if (!post.title && !url) throw Error(where + 'add a title or link.');
    for (const key of counts) if (places[key] >= 0) post[key] = count(at(key), where + key);
    posts.push(clean(post));
  });
  return { source: 'Your file', rows: posts };
}

function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}
const lines = (bytes) =>
  parseCsv(
    decode(bytes)
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n'),
  );

/** Every table in a CSV, a spreadsheet or an archive of them. */
export async function openTables(bytes, empty = 'The file has no rows.') {
  let sheets;
  if (isZip(bytes)) {
    const zip = unzip(bytes);
    if (zip.names.includes('xl/workbook.xml')) sheets = await workbook(zip);
    else {
      // YouTube Studio and TikTok download an archive with one or more tables.
      sheets = [];
      for (const name of zip.names.filter((n) => /\.xlsx$/i.test(n)).slice(0, 3))
        sheets.push(...(await workbook(unzip(await zip.read(name)))));
      for (const name of zip.names.filter((n) => /\.csv$/i.test(n)).slice(0, 10))
        sheets.push({ name, rows: lines(await zip.read(name)) });
    }
  } else sheets = [{ name: '', rows: lines(bytes) }];
  sheets = sheets.filter((s) => s.rows.length > 1);
  if (!sheets.length) throw Error(empty);
  return sheets;
}

/** With a mapping, reads the first table that has it. Without one, recognizes
 * the file or returns its columns so that the owner can match them. */
export async function readPosts(bytes, mapping) {
  const sheets = await openTables(bytes, 'The file has no posts.');
  if (
    !mapping &&
    !isZip(bytes) &&
    ['date', 'platform', 'title'].every((key) =>
      sheets[0].rows[0].some((c) => has(columns[key], c)),
    )
  )
    return finish({ source: 'Your list', rows: contentRows(decode(bytes)) });
  const order = dayFirst(sheets.flatMap((s) => s.rows.flat()));
  if (mapping) {
    const rows = (sheets.find((s) => s.name === mapping.sheet) ?? sheets[0]).rows;
    return finish(mapped(rows, mapping, order));
  }
  const known = linkedinAccount(sheets, order) ?? linkedinPost(sheets, order);
  if (known) return finish(known);
  for (const { rows } of sheets)
    for (const layout of tables) {
      const found = table(rows, layout, order);
      if (found) return finish(found);
    }
  for (const { name, rows } of sheets) {
    const about = describe(rows);
    if (about)
      return { sheet: name, headers: about.headers, example: about.example, guess: about.guess };
  }
  throw Error('We found no table in this file.');
}
function finish({ source, rows, skipped = {} }) {
  if (rows.some((row) => !row.date)) throw Error('A post has no readable publication date.');
  if (!rows.length) throw Error('The file has no posts.');
  const dates = rows.map((row) => row.date).sort();
  return { source, rows, skipped, from: dates[0], to: dates.at(-1) };
}
/** The server accepts 200 posts and 96 KiB at a time. */
export function batches(rows, most = 200, bytes = 80000) {
  const all = [];
  let current = [],
    size = 0;
  for (const row of rows) {
    const next = new TextEncoder().encode(JSON.stringify(row)).length + 1;
    if (current.length && (current.length >= most || size + next > bytes)) {
      all.push(current);
      current = [];
      size = 0;
    }
    current.push(row);
    size += next;
  }
  if (current.length) all.push(current);
  return all;
}
