import { DatabaseSync } from 'node:sqlite';
import { contentSchema, importPosts } from '../dist/content/library.js';
import { contentReport } from '../dist/content/report.js';

// A fixed date keeps the page and its arithmetic reproducible.
const now = new Date('2026-06-05T12:00:00Z');
const samples = [
  ['2026-06-02', 'linkedin', 'What I check before signing', 'contracts', 1210],
  ['2026-05-26', 'linkedin', 'Day rate or fixed fee?', 'pricing', 2480],
  ['2026-05-19', 'linkedin', 'A look at my studio', 'studio', 610],
  ['2026-05-12', 'linkedin', 'Three questions for new clients', 'clients', 890],
  ['2026-05-05', 'linkedin', 'How I raised my prices', 'pricing', 2030],
  ['2026-04-28', 'linkedin', 'Reading a brief properly', 'clients', 760],
  ['2026-04-21', 'linkedin', 'Why I stopped discounting', 'pricing', 1640],
  ['2026-04-14', 'linkedin', 'Saying no politely', 'clients', 820],
  ['2026-05-21', 'newsletter', 'May letter', 'studio', 402],
  ['2026-04-23', 'newsletter', 'April letter: my price list', 'pricing', 655],
  ['2026-03-26', 'newsletter', 'March letter', 'clients', 398],
  ['2026-03-12', 'newsletter', 'A winter of proposals', 'clients', 421],
];
export function contentExample() {
  const db = new DatabaseSync(':memory:');
  try {
    contentSchema(db);
    importPosts(
      db,
      'sample',
      samples.map(([date, platform, title, topic, views]) => ({
        date,
        platform,
        title,
        topic,
        views,
      })),
      now,
    );
    return contentReport(db, 'sample', now, 90);
  } finally {
    db.close();
  }
}
const times = (value) => value.toFixed(1).replace(/\.0$/, '') + '×';
export function contentCard(report, esc) {
  return `<figure class="sheet worked"><figcaption><span>What worked</span><span>Last 90 days · Sample data</span></figcaption>
<p class="next"><strong>${esc(report.suggestion.title)}</strong>${esc(report.suggestion.detail)}</p>
<ol>${report.best
    .slice(0, 4)
    .map(
      (post) =>
        `<li><b>${times(post.multiple)}</b><span>${esc(post.title)}<small>${esc(post.label)} · ${post.counts.views.toLocaleString('en-US')} views</small></span></li>`,
    )
    .join('')}</ol>
<p class="basis">${report.platforms
    .map((p) => `Usually ${Math.round(p.usual).toLocaleString('en-US')} on ${esc(p.label)}`)
    .join(' · ')}</p></figure>`;
}
