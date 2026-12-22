import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { formatContent } from '../src/content/cli.js';
import { contentSchema, importPosts, libraryItems } from '../src/content/library.js';
import { contentReport } from '../src/content/report.js';
import { addDays } from '../src/time.js';

const start = '2026-05-01';
const at = (n: number) => new Date(addDays(start, n) + 'T12:00:00Z');
const library = () => {
  const db = new DatabaseSync(':memory:');
  contentSchema(db);
  return db;
};
/** Views of one post, published on day `from`, as seen on day `on`. */
const see = (db: DatabaseSync, title: string, from: number, on: number, views: number) =>
  importPosts(
    db,
    'w',
    [{ date: addDays(start, from), platform: 'linkedin', title, views }],
    at(on),
  );
/** Four older posts: 40 views on day 3, 100 after a week, 1,000 much later. */
const older = (db: DatabaseSync) => {
  for (const [i, title] of ['A', 'B', 'C', 'D'].entries()) {
    see(db, title, i, i + 3, 40);
    see(db, title, i, i + 7, 100);
    see(db, title, i, 40, 1000);
  }
};

test('a new post is compared with the first week of older ones, not with their longer life', () => {
  const db = library();
  older(db);
  see(db, 'New', 30, 37, 200);
  see(db, 'New', 30, 40, 210);
  const report = contentReport(db, 'w', at(40));
  const [post] = report.posts;
  assert.deepEqual([post!.title, post!.multiple, post!.basis], ['New', 2, 'week']);
  assert.equal(post!.counts.views, 210); // The page still shows the count so far.
  assert.deepEqual([report.platforms[0]!.usual, report.platforms[0]!.week], [1000, 100]);
  assert.match(report.suggestion.detail, /^In its first week it got 2×/);
  assert.match(formatContent(report), /usually 1,000 views, 100 in the first week/);
  db.close();
});

test('posts met later keep the comparison of counts so far', () => {
  const db = library();
  older(db);
  see(db, 'Found late', 1, 40, 3000);
  const post = contentReport(db, 'w', at(40)).posts.find((p) => p.title === 'Found late')!;
  assert.deepEqual([post.multiple, post.basis, post.pace], [3, 'total', null]);
  const few = library();
  see(few, 'A', 0, 7, 100);
  see(few, 'B', 0, 7, 100);
  see(few, 'C', 0, 40, 100);
  see(few, 'D', 0, 40, 100);
  const report = contentReport(few, 'w', at(40));
  assert.equal(report.platforms[0]!.week, null);
  assert.ok(report.posts.every((p) => p.basis === 'total'));
});

test('a missed seventh day uses a neighbour and a later one is not a first week', () => {
  const db = library();
  for (const [title, day] of [
    ['A', 6],
    ['B', 7],
    ['C', 8],
    ['D', 7],
    ['E', 9],
  ] as const)
    see(db, title, 0, day, 100);
  const basis = Object.fromEntries(
    contentReport(db, 'w', at(20)).posts.map((p) => [p.title, p.basis]),
  );
  // A was last read on day six, so it has not settled.
  assert.deepEqual(basis, { A: null, B: 'total', C: 'total', D: 'total', E: 'total' });
  see(db, 'A', 0, 12, 100);
  const later = contentReport(db, 'w', at(20)).posts;
  assert.deepEqual(
    later
      .filter((p) => p.basis === 'week')
      .map((p) => p.title)
      .sort(),
    ['A', 'B', 'C', 'D'],
  );
});

test('a young post is compared at the same age and a strong start comes first', () => {
  const db = library();
  older(db);
  see(db, 'New', 40, 41, 30);
  assert.equal(contentReport(db, 'w', at(41)).posts[0]!.pace, null); // One day says little.
  see(db, 'New', 40, 43, 100);
  const report = contentReport(db, 'w', at(43));
  assert.deepEqual(report.posts[0]!.pace, { days: 3, multiple: 2.5 });
  assert.equal(report.posts[0]!.multiple, null); // Shown, and never ranked.
  assert.ok(!report.best.some((p) => p.title === 'New'));
  assert.match(report.suggestion.title, /“New” is off to a strong start/);
  assert.match(formatContent(report), /2\.5× +LinkedIn +New, after 3 days/);
  see(db, 'New', 40, 44, 120);
  assert.equal(contentReport(db, 'w', at(44)).posts[0]!.pace, null); // Nobody was read on day four.
});

test('a library from before this version opens and starts to note ages', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE content_items(workspace TEXT,id TEXT,platform TEXT NOT NULL,handle TEXT NOT NULL,url TEXT NOT NULL,title TEXT NOT NULL,format TEXT NOT NULL,topic TEXT NOT NULL,published TEXT NOT NULL,seen TEXT NOT NULL,PRIMARY KEY(workspace,id)) STRICT',
  );
  db.prepare('INSERT INTO content_items VALUES(?,?,?,?,?,?,?,?,?,?)').run(
    ...['w', 'x', 'linkedin', '', '', 'Old', 'post', '', start, start],
  );
  db.exec(
    'CREATE TABLE content_readings(workspace TEXT,item TEXT,metric TEXT,day TEXT,value INTEGER NOT NULL,PRIMARY KEY(workspace,item,metric,day)) STRICT',
  );
  for (const row of [
    ['w', 'x', 'views', addDays(start, 9), 70],
    ['w', 'x', 'views', addDays(start, 2), 40],
    ['w', 'x', 'likes', addDays(start, 2), 3],
    ['v', 'x', 'views', addDays(start, 30), 999],
  ])
    db.prepare('INSERT INTO content_readings VALUES(?,?,?,?,?)').run(...row);
  contentSchema(db);
  contentSchema(db);
  const [old] = libraryItems(db, 'w', '');
  assert.deepEqual([old!.early, old!.counts], [{}, { likes: 3, views: 70 }]);
  see(db, 'New', 0, 2, 5);
  see(db, 'New', 0, 2, 6);
  const item = libraryItems(db, 'w', '').find((i) => i.title === 'New')!;
  assert.deepEqual(item.early, { views: { 2: 6 } });
});
