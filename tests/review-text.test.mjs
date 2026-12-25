import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrast, ledByKind, reviewText } from '../web/content.js';

const link = (label, count) => ({ label, where: 'LinkedIn', count });
const report = {
  goal: 'bookings',
  window: { from: '2024-09-23', to: '2024-12-21' },
  posts: [{}, {}],
  omitted: 0,
  results: { links: [link('Prices', 4), link('Quiet', 0), link('Unread', null)], heard: [] },
  counted: [
    { names: true, through: 4, without: 5, unknown: 3 },
    { names: false, through: 0, without: 9, unknown: 9 },
  ],
  best: [{ title: 'Prices', label: 'LinkedIn', multiple: 2.5 }],
  suggestion: { key: 'link:prices', title: 'Follow up on “Prices”' },
};
const week = (from, outcomes) => ({ from, outcomes });

test('the review says what is missing and counts only full weeks in the period', () => {
  const text = reviewText(report, [
    week('2024-12-16', 100), // Ends after the period.
    week('2024-12-09', 3),
    week('2024-12-02', null),
    week('2024-11-25', 4),
    week('2024-11-18', null), // Before the first number.
    week('2024-09-16', 100), // Starts before the period.
  ]);
  assert.match(text, /^Bookings and posts from 23 Sept? 2024 to 21 Dec 2024$/m);
  assert.match(text, /^7 bookings in 2 full weeks\. 1 week without a number\.$/m);
  assert.match(text, /^- “Prices” \(LinkedIn\): 4$/m);
  assert.doesNotMatch(text, /Quiet|Unread/);
  assert.match(text, /^We could check the link for 9 of the bookings:$/m);
  assert.match(text, /^- None of these links: 5$/m);
  assert.match(text, /^For 3 we could not check/m);
  assert.match(text, /^Next: Follow up on “Prices”\.$/m);
});
test('a review without numbers claims nothing', () => {
  const text = reviewText(
    {
      ...report,
      window: { from: '2014-12-24', to: '2024-12-21' },
      results: { links: [], heard: [] },
      counted: [],
      best: [],
      suggestion: { key: 'link:prices', title: 'Done this week', done: true },
    },
    [week('2024-12-09', null)],
  );
  assert.equal(
    text,
    'Bookings and posts until 21 Dec 2024\n\nNo weekly number of bookings yet.\n2 posts published.',
  );
});

test('topics add up what their links brought, and a shared link counts once', () => {
  const posts = [
    ['a', 'pricing'],
    ['b', 'pricing'],
    ['c', 'stories'],
    ['d', 'stories'],
    ['e', 'alone'],
  ].map(([id, topic]) => ({ id, topic }));
  const led = (count, ...ids) => ({ count, posts: ids.map((id) => ({ id })) });
  const by = (...links) => ledByKind({ goal: 'enquiries', posts, results: { links } }, 'topic');
  assert.equal(
    by(led(3, 'a', 'b'), led(1, 'c'), led(0, 'd'), led(9, 'e')),
    'By topic: #pricing 3 enquiries from 2 posts · #stories 1 enquiry from 2 posts.',
  );
  // Across topics, unread or in a post we do not list: it belongs to no topic.
  assert.equal(
    by(led(3, 'a', 'b'), led(5, 'b', 'c'), led(0, 'c', 'd'), led(null, 'c'), led(2, 'gone')),
    'By topic: #pricing 3 enquiries from 2 posts · #stories 0 enquiries from 2 posts.',
  );
  assert.equal(by(led(3, 'a', 'b'), led(1, 'c')), ''); // One post is not a topic.
  assert.equal(by(led(0, 'a', 'b'), led(0, 'c', 'd')), '');
});
test('reach and results are contrasted only when they point to different posts', () => {
  const post = (title, multiple, count, shared = false) => ({
    title,
    multiple,
    label: 'YouTube',
    led: { count, shared },
  });
  assert.equal(
    contrast([post('Quiet', 0.8, 4), post('Viral', 5, 0)], 'bookings'),
    '“Quiet” brought 4 bookings. “Viral” did better on YouTube (5×) and brought 0.',
  );
  for (const posts of [
    [post('Both', 5, 4), post('Neither', 0.8, 0)],
    [post('One', 0.8, 1), post('Viral', 5, 0)], // One result can be luck.
    [post('Shared', 0.8, 4, true), post('Viral', 5, 0)],
    [post('Quiet', 0.8, 4), post('Unread', 5, null)],
  ])
    assert.equal(contrast(posts, 'bookings'), '');
});
