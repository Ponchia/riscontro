// Shared by the browser and the CLI. Runs before anything is sent or saved.
export const columns = {
  date: ['date', 'published', 'publication date', 'created date', 'send date', 'post date'],
  platform: ['platform', 'network', 'channel'],
  title: ['title', 'post title', 'subject', 'subject line', 'name', 'text'],
  url: ['url', 'link', 'post link', 'permalink'],
  format: ['format', 'type', 'content type'],
  topic: ['topic', 'theme'],
  views: ['views', 'impressions', 'opens', 'plays', 'reach'],
  likes: ['likes', 'reactions', 'favorites'],
  comments: ['comments', 'replies'],
  shares: ['shares', 'reposts', 'retweets', 'forwards'],
  clicks: ['clicks', 'link clicks'],
  engagements: ['engagements', 'interactions'],
};
export const counts = ['views', 'likes', 'comments', 'shares', 'clicks', 'engagements'];
export const contentTemplate = [
  'date,platform,title,url,format,topic,views,likes,comments,shares,clicks',
  '2026-10-05,linkedin,Three pricing mistakes,https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000001/,post,pricing,1840,42,9,3,',
  '2026-10-12,newsletter,October letter,,issue,pricing,612,,4,,58',
  '',
].join('\r\n');

export function parseCsv(text) {
  const first = text.split('\n', 1)[0];
  const separator = [',', ';', '\t']
    .map((mark) => [mark, first.split(mark).length])
    .reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const rows = [];
  let row = [],
    cell = '',
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (c === separator) {
      row.push(cell.trim());
      cell = '';
    } else if (c === '\n') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (quoted) throw Error('A quoted value is not closed. Check the file.');
  if (cell.trim() || row.length) rows.push([...row, cell.trim()]);
  return rows.filter((r) => r.some(Boolean));
}
export function contentRows(text) {
  const [header, ...rows] = parseCsv(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  if (!header || !rows.length) throw Error('The file has no posts. Start from the template.');
  if (rows.length > 200) throw Error('Import up to 200 posts at a time.');
  const places = {};
  header.forEach((name, i) => {
    const key = Object.keys(columns).find((k) => columns[k].includes(name.toLowerCase()));
    if (!key) return;
    if (places[key] !== undefined) throw Error('Two columns both describe ' + key + '. Keep one.');
    places[key] = i;
  });
  for (const key of ['date', 'platform', 'title'])
    if (places[key] === undefined) throw Error('Add a ' + key + ' column.');
  return rows.map((cells, i) => {
    const result = {};
    for (const [key, at] of Object.entries(places)) {
      const value = cells[at] ?? '';
      if (!value && key !== 'title') continue;
      if (!counts.includes(key)) {
        result[key] = value;
        continue;
      }
      // 1,840 and 1.840 mean different things in different countries. Do not guess.
      if (!/^\d{1,12}$/.test(value))
        throw Error('Row ' + (i + 1) + ': write ' + key + ' as a whole number without separators.');
      result[key] = Number(value);
    }
    for (const key of ['date', 'platform', 'title'])
      if (!result[key]) throw Error('Row ' + (i + 1) + ': add a ' + key + '.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(result.date))
      throw Error('Row ' + (i + 1) + ': write the date as YYYY-MM-DD.');
    result.platform = result.platform.toLowerCase();
    return result;
  });
}
