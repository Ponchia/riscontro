import test from 'node:test';
import assert from 'node:assert/strict';
import { lines, shape } from '../scripts/answer-shape.mjs';

test('the shape of a real answer never shows its contents', () => {
  const seen = shape({
    data: [
      {
        status: 'paid',
        type: 'Ada Lovelace', // A state field can still hold something else.
        email: 'ada@example.org',
        amount: 4200,
        created: '2026-12-18T10:00:00Z',
        local: '2026-12-18 10:00:00',
        answers: { 'ada@example.org': 'Call me', q_1: '079 000 00 00' },
        metadata: { utm_campaign: 'riscontro-test-0a1b2c3d' },
      },
      { status: 'refunded', email: null },
    ],
    more: [],
  });
  const text = lines(seen).join('\n');
  assert.doesNotMatch(text, /ada@|Lovelace|4200|Call me|079|2026|0a1b/i);
  assert.match(text, /^\.data\[\]\.status: "paid" \| "refunded"$/m);
  assert.match(text, /^\.data\[\]\.email: null \| text$/m);
  assert.match(text, /^\.data\[\]\.created: time with zone$/m);
  assert.match(text, /^\.data\[\]\.local: time without zone$/m);
  assert.match(text, /^\.data\[\]\.metadata\.utm_campaign: test name$/m);
  assert.match(text, /^\.more: empty list$/m);
});
