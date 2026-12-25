import { contentTemplate } from './content-csv.js';

const metricNames = {
  views: 'views',
  likes: 'likes',
  comments: 'comments',
  shares: 'shares',
  clicks: 'clicks',
  engagements: 'interactions',
};
const shortDate = (value) =>
  new Date(value + 'T12:00Z').toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    // A date from another year is unclear without it.
    ...(value.slice(0, 4) === new Date().toISOString().slice(0, 4) ? {} : { year: 'numeric' }),
  });
const amount = (value) => (value === null ? '—' : value.toLocaleString());
const many = (n, word = 'post') => amount(n) + ' ' + word + (n === 1 ? '' : 's');
const times = (value) => value.toFixed(1).replace(/\.0$/, '') + '×';
const single = {
  bookings: 'booking',
  enquiries: 'enquiry',
  calls: 'call',
  orders: 'order',
  signups: 'signup',
};
const outcomes = (n, goal) => amount(n) + ' ' + (n === 1 ? (single[goal] ?? goal) : goal);
/** What the owner is really after, beside what the platform counts. */
const ledText = ({ count, shared }, goal) =>
  outcomes(count, goal) + ' through ' + (shared ? 'a link it shares with other posts' : 'its link');
let period = 90,
  filter = '',
  order = 'newest';

export function postLine(el, post, platforms, goal) {
  const row = el('article', '', 'post');
  const main = el('div', '', 'post-main');
  let name;
  if (post.url) {
    name = el('a', post.title);
    name.href = post.url;
    name.target = '_blank';
    name.rel = 'noopener noreferrer';
  } else name = el('strong', post.title);
  main.append(
    name,
    el(
      'small',
      [post.label, shortDate(post.published), post.format, post.topic && '#' + post.topic]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  const result = el('div', '', 'post-result');
  const metric = platforms.find((p) => p.platform === post.platform)?.metric ?? 'result';
  if (post.multiple != null) {
    const badge = el('b', times(post.multiple), post.multiple >= 1.2 ? 'up' : '');
    const early = post.basis === 'week';
    badge.title =
      'Compared with your usual ' +
      metric +
      ' on ' +
      post.label +
      (early ? ' after seven days' : '');
    result.append(badge);
    if (early) result.append(el('span', 'first week', 'basis'));
  } else if (post.pace) {
    const badge = el('b', times(post.pace.multiple), post.pace.multiple >= 1.2 ? 'up' : '');
    badge.title =
      'Compared with the ' + metric + ' your other posts on ' + post.label + ' had at this age';
    result.append(badge, el('span', 'after ' + post.pace.days + ' days', 'early'));
  } else if (!post.settled) result.append(el('span', 'Too early', 'early'));
  const figures = Object.keys(metricNames)
    .filter((key) => post.counts[key] !== undefined)
    .map(
      (key) =>
        amount(post.counts[key]) +
        ' ' +
        (post.counts[key] === 1 ? metricNames[key].slice(0, -1) : metricNames[key]),
    );
  result.append(el('small', figures.join(' · ') || 'No counts'));
  if (goal && post.led && post.led.count !== null)
    result.append(el('small', ledText(post.led, goal), post.led.count ? 'led up' : 'led'));
  row.append(main, result);
  return row;
}
/** The week's one suggestion can be answered, so it does not come back next week. */
export function adviceAnswers(el, parent, advice, answer) {
  if (!advice.key || advice.done) return;
  const row = el('div', '', 'advice-answers');
  for (const [value, label] of [
    ['done', 'Done'],
    ['skipped', 'Not for me'],
  ]) {
    const choice = el('button', label, 'link');
    choice.type = 'button';
    choice.onclick = () => answer({ key: advice.key, answer: value });
    row.append(choice);
  }
  parent.append(row);
}
export const adviceNotes = {
  done: 'Marked as done. We’ll show how your next posts do.',
  skipped: 'Noted. We won’t suggest it again for half a year.',
};
export const adviceOutcome = (result) =>
  'On ' +
  shortDate(result.day) +
  ' you marked “' +
  result.title +
  '” as done. ' +
  (result.posts === 1
    ? 'The one comparable post since then got '
    : 'The ' + result.posts + ' comparable posts since then typically got ') +
  times(result.typical) +
  ' your usual result. Other things may explain the difference.';
/** The same offer twice, over the same number of days. The numbers speak, not a verdict. */
export const followText = ({ first, label, ready, compared }, goal) =>
  compared
    ? goal[0].toUpperCase() +
      goal.slice(1) +
      ' in the first ' +
      compared.days +
      ' days of each link: ' +
      amount(compared.first) +
      ' through “' +
      first.label +
      '”, ' +
      amount(compared.next) +
      ' through “' +
      label +
      '”. Small numbers change easily, and other things may explain the difference.'
    : ready >= new Date().toISOString().slice(0, 10)
      ? 'From ' +
        shortDate(ready) +
        ' we compare “' +
        label +
        '” with “' +
        first.label +
        '”, when its link is a week old.'
      : 'We can’t compare “' +
        label +
        '” with “' +
        first.label +
        '”, because the service was not read on all the days we need.';
/** A short review the owner can edit and send. It holds totals and names of the
 * owner's own posts. What we do not know is said, never left out. */
export function reviewText(
  { goal, window, results, counted, posts, omitted, best, suggestion },
  weeks,
) {
  const inside = weeks.filter(
    (week) =>
      week.from >= window.from &&
      new Date(Date.parse(week.from) + 6 * 86400000).toISOString().slice(0, 10) <= window.to,
  );
  const known = inside.filter((week) => week.outcomes !== null);
  // Weeks before the first number were never counted, so they are not missing.
  const missing = inside.findLastIndex((week) => week.outcomes !== null) + 1 - known.length;
  const lines = [
    goal[0].toUpperCase() +
      goal.slice(1) +
      ' and posts ' +
      // “Everything” starts long before the first post.
      (Date.parse(window.to) - Date.parse(window.from) > 366 * 86400000
        ? 'until '
        : 'from ' + shortDate(window.from) + ' to ') +
      shortDate(window.to),
    '',
    known.length
      ? amount(known.reduce((sum, week) => sum + week.outcomes, 0)) +
        ' ' +
        goal +
        ' in ' +
        many(known.length, 'full week') +
        '.' +
        (missing ? ' ' + many(missing, 'week') + ' without a number.' : '')
      : 'No weekly number of ' + goal + ' yet.',
    many(posts.length + omitted) + ' published.',
  ];
  const used = results.links.filter((link) => link.count);
  const sum = (key) => counted.reduce((total, entry) => total + (entry.names ? entry[key] : 0), 0);
  // The weekly number can hold more than the services and files whose links we could check.
  const checked = sum('through') + sum('without');
  if (checked) {
    lines.push('', 'We could check the link for ' + amount(checked) + ' of the ' + goal + ':');
    for (const link of used.slice(0, 5))
      lines.push('- “' + link.label + '” (' + link.where + '): ' + amount(link.count));
    if (used.length > 5)
      lines.push(
        '- Other links: ' + amount(used.slice(5).reduce((sum, link) => sum + link.count, 0)),
      );
    if (sum('without')) lines.push('- None of these links: ' + amount(sum('without')));
  }
  if (sum('unknown'))
    lines.push('For ' + amount(sum('unknown')) + ' we could not check which link was used.');
  if (results.heard.length)
    lines.push(
      'When asked, people said: ' +
        results.heard.map((h) => h.label + ' (' + amount(h.count) + ')').join(', ') +
        '.',
    );
  if (best.length)
    lines.push(
      '',
      'Best post compared with what is usual there: “' +
        best[0].title +
        '” (' +
        best[0].label +
        '), ' +
        times(best[0].multiple) +
        '.',
    );
  if (suggestion.key && !suggestion.done) lines.push('', 'Next: ' + suggestion.title + '.');
  if (used.length)
    lines.push('', 'A link shows the last step, not everything that led to the decision.');
  return lines.join('\n');
}
export function standouts(el, parent, report, goal, limit = 3) {
  if (!report.best.length) {
    parent.append(el('p', report.suggestion.detail, 'hint'));
    return;
  }
  for (const post of report.best.slice(0, limit))
    parent.append(postLine(el, post, report.platforms, goal));
}
/** What each topic or format brought. A single post says nothing about its topic. */
export function ledByKind({ posts, results, goal }, kind) {
  const saved = new Map(posts.map((post) => [post.id, post]));
  const groups = new Map();
  for (const link of results.links) {
    if (link.count === null || !link.posts.length) continue;
    const names = new Set(link.posts.map(({ id }) => saved.get(id)?.[kind]));
    const [name] = names;
    // A link in posts about different things belongs to none of them.
    if (names.size > 1 || !name) continue;
    const group = groups.get(name) ?? { count: 0, posts: new Set() };
    group.count += link.count;
    for (const { id } of link.posts) group.posts.add(id);
    groups.set(name, group);
  }
  const rows = [...groups]
    .filter(([, group]) => group.posts.size > 1)
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
  if (rows.length < 2 || !rows[0][1].count) return '';
  return (
    'By ' +
    kind +
    ': ' +
    rows
      .slice(0, 5)
      .map(
        ([name, group]) =>
          (kind === 'topic' ? '#' : '') +
          name +
          ' ' +
          outcomes(group.count, goal) +
          ' from ' +
          many(group.posts.size),
      )
      .join(' · ') +
    '.'
  );
}
/** Reach and results often point to different posts. Say so when the numbers do. */
export function contrast(posts, goal) {
  const known = posts.filter((post) => post.led && post.led.count !== null && !post.led.shared);
  const top = known.reduce((a, b) => (b.led.count > (a?.led.count ?? 1) ? b : a), undefined);
  const seen = known
    .filter((post) => post.multiple !== null)
    .reduce((a, b) => (b.multiple > (a?.multiple ?? 0) ? b : a), undefined);
  if (!top || !seen || seen === top || seen.led.count >= top.led.count) return '';
  if (top.multiple !== null && top.multiple >= seen.multiple) return '';
  return (
    '“' +
    top.title +
    '” brought ' +
    outcomes(top.led.count, goal) +
    '. “' +
    seen.title +
    '” did better on ' +
    seen.label +
    ' (' +
    times(seen.multiple) +
    ') and brought ' +
    amount(seen.led.count) +
    '.'
  );
}

export function contentPanel(
  parent,
  { api, el, hint, box, field, button, form, download, run, changed, weeks },
) {
  const area = el('div', '', 'content-area');
  parent.append(area);
  let message = '';
  async function refresh(note = '') {
    message = note;
    const report = await api('content', { days: period });
    if (area.isConnected) draw(report);
  }
  async function act(action, value, note) {
    const result = await api(action, value);
    changed();
    await refresh(typeof note === 'function' ? note(result) : note);
  }
  const outcome = ({ checked }, label) =>
    !checked
      ? label + ' added. The first check runs today.'
      : checked.status === 'failed'
        ? label + ' added, but the check failed. ' + checked.message
        : checked.posts
          ? label + ': ' + many(checked.posts) + ' found.'
          : label + ' added. It has no public posts yet.';

  function draw(report) {
    area.replaceChildren();
    if (message) {
      const note = el('p', message, 'info');
      note.setAttribute('role', 'status');
      area.append(note);
    }
    const empty = !report.total;
    const advice = el('article', '', 'content-advice');
    advice.append(el('strong', report.suggestion.title), el('p', report.suggestion.detail));
    adviceAnswers(el, advice, report.suggestion, (value) =>
      run(() => act('content-advice', value, adviceNotes[value.answer])),
    );
    if (report.followUp) advice.append(hint(followText(report.followUp, report.goal)));
    else if (report.adviceResult) advice.append(hint(adviceOutcome(report.adviceResult)));
    area.append(advice);
    if (report.next) nextLink(report);
    if (empty) {
      accounts(report, true);
      results(report);
      keyed(report);
      manual(report, false);
      return;
    }
    const controls = el('div', '', 'content-controls');
    area.append(controls);
    const span = field(
      controls,
      'Published in',
      'period',
      [
        ['30', 'Last 30 days'],
        ['90', 'Last 90 days'],
        ['365', 'Last 12 months'],
        ['3650', 'Everything'],
      ],
      String(period),
    );
    span.onchange = () => {
      period = Number(span.value);
      run(() => refresh());
    };
    if (report.best.length) {
      area.append(el('h3', 'What did better than usual'));
      standouts(el, area, report, report.goal, 5);
    }
    results(report);
    if (report.again.length) {
      area.append(el('h3', 'Worth sharing again'));
      for (const post of report.again)
        area.append(postLine(el, post, report.platforms, report.goal));
      area.append(
        hint(
          'Over four months old, and at least twice the usual result of everything in your library on that platform. Update it or adapt it for another channel.',
        ),
      );
    }
    if (report.patterns.length) {
      area.append(el('h3', 'What tends to work'));
      const list = el('div', '', 'patterns');
      for (const p of report.patterns.slice(0, 8)) {
        const line = el('div', '', 'pattern');
        const meter = el('progress');
        meter.max = Math.max(...report.patterns.map((x) => x.multiple), 1);
        meter.value = p.multiple;
        meter.setAttribute('aria-hidden', 'true');
        line.append(
          el('span', (p.kind === 'topic' ? '#' : p.kind === 'weekday' ? 'On ' : '') + p.name),
          meter,
          el('b', times(p.multiple)),
          el('small', p.posts + ' posts' + (p.clear ? '' : ', could be chance')),
        );
        list.append(line);
      }
      area.append(list);
    }
    if (report.platforms.some((p) => p.usual !== null))
      area.append(
        hint(
          'Your usual result: ' +
            report.platforms
              .filter((p) => p.usual !== null)
              .map((p) => amount(Math.round(p.usual)) + ' ' + p.metric + ' on ' + p.label)
              .join(' · ') +
            '. This is the median of posts at least seven days old. Each platform is compared only with itself.' +
            (report.platforms.some((p) => p.week !== null)
              ? ' Results marked “first week” compare only the first seven days, so older posts have no head start.'
              : ''),
        ),
      );
    reach(report);
    posts(report);
    publicPage();
    accounts(report, false);
    keyed(report);
    manual(report, false);
  }
  function results(report) {
    const { goal, results: found, counted, naming } = report;
    if (!goal) return;
    area.append(el('h3', 'What led to ' + goal));
    const lines = el('div', '', 'link-rows');
    area.append(lines);
    const testable = counted.some((c) => c.names && c.active);
    for (const link of found.links) {
      const follow = report.followUps.find((f) => f.tag === link.tag);
      lines.append(linkLine(link, goal, testable, follow, report));
    }
    const other = contrast(report.posts, goal);
    if (other) area.append(el('p', other));
    const kinds = ['topic', 'format'].map((kind) => ledByKind(report, kind)).filter(Boolean);
    for (const line of kinds) area.append(el('p', line));
    if (kinds.length)
      area.append(hint('Only posts whose link was counted. Small numbers change easily.'));
    const named = counted.filter((c) => c.names && c.total);
    for (const { label, total, through, without, unknown } of named)
      area.append(
        hint(
          [
            label + ' · ' + amount(total) + ' ' + goal + ' in this period.',
            amount(through) + ' came through one of these links.',
            ...(without ? [amount(without) + ' came without one of these links.'] : []),
            ...(unknown
              ? ['For ' + amount(unknown) + ' we could not check which link was used.']
              : []),
          ].join(' '),
        ),
      );
    if (named.length) {
      if (named.length > 1)
        area.append(hint('The same person may appear in more than one service.'));
    } else if (!found.links.length)
      area.append(
        hint(
          'Make a link for each post that points to your booking page, form or shop. We count the ' +
            goal +
            ' that arrive through it. No script or cookie is needed on your site.',
        ),
      );
    for (const { label, names, setup } of counted)
      if (!names)
        area.append(
          hint(label + ' doesn’t tell us which link somebody used. Ask them, and add it below.'),
        );
      else if (setup && found.links.length && !found.through && !found.links.some((l) => l.tested))
        area.append(hint(setup));
    if (!counted.length && found.links.length)
      area.append(
        hint(
          naming.length
            ? 'To count ' +
                goal +
                ' for each link, connect ' +
                naming.join(' or ') +
                ' under Sources, or count a file that holds the link names.'
            : 'No service we read counts ' +
                goal +
                ' for each link yet. Ask people how they found you, and add it below.',
        ),
      );
    if (found.heard.length)
      area.append(
        el(
          'p',
          'People told you they came from: ' +
            found.heard.map((h) => h.label + ' (' + amount(h.count) + ')').join(', ') +
            '.',
        ),
      );
    makeLink(report);
    keepLink(report);
    heard(report);
    review(report);
  }
  /** One test per address shows whether the booking page, form or shop keeps the name. */
  function linkTest(more, link, goal) {
    more.append(
      hint(
        link.tested
          ? 'Tested on ' +
              shortDate(link.tested) +
              '. The name came back. Test again after you change the form or page.'
          : 'Test this address once before you rely on it. Open the test link, ' +
              (goal === 'orders'
                ? 'buy something once and refund it. This is a real purchase, so use a free or cheap product.'
                : 'book or answer once and cancel or delete it afterwards.') +
              ' It has its own name and is never counted. Don’t share it.',
      ),
    );
    const open = el('a', 'Open test link', 'button link');
    open.href = link.test;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    more.append(open);
    button(more, 'Look for my test', async () => {
      const { found, looked } = await api('content-link-test', link.tag);
      changed();
      await refresh(
        found
          ? found + ' returned the name of your test. This link works, and the test is not counted.'
          : looked
              .map(({ label, arrived, setup }) =>
                arrived === null
                  ? 'We could not read ' + label + ' just now. Try again later.'
                  : label +
                    (arrived
                      ? ' shows ' +
                        amount(arrived) +
                        ' new since yesterday, but none has the name of the test. ' +
                        setup
                      : ' shows nothing new since yesterday. It can take a few minutes to appear.'),
              )
              .join(' '),
      );
    });
  }
  function linkLine(link, goal, testable, follow, report) {
    const row = el('article', '', 'post');
    const main = el('div', '', 'post-main');
    main.append(
      el('strong', link.label),
      el(
        'small',
        link.where +
          (link.kept ? ' · your own link, added ' : ' · made ') +
          shortDate(link.created) +
          (link.tested
            ? ' · tested ' + shortDate(link.tested)
            : testable && !link.count
              ? ' · not tested'
              : ''),
      ),
      // A post with the same name says nothing new.
      ...(link.posts.some((post) => post.title !== link.label)
        ? [
            el(
              'small',
              link.posts.length > 1
                ? 'In ' + many(link.posts.length)
                : 'In “' + link.posts[0].title + '”',
            ),
          ]
        : []),
    );
    const result = el('div', '', 'post-result');
    result.append(el('b', amount(link.count), link.count ? 'up' : ''));
    if (link.count === null) result.append(el('small', 'Not counted yet'));
    row.append(main, result);
    const more = box(row, 'Link');
    more.className = 'post-edit';
    const address = field(more, 'Use this in the post', 'link-' + link.tag, 'text', link.url);
    address.readOnly = true;
    address.onfocus = () => address.select();
    if (follow) more.append(hint(followText(follow, goal)));
    carrier(more, link, report);
    button(more, 'Copy link', async () => {
      await navigator.clipboard.writeText(link.url);
      await refresh('Link copied.');
    });
    button(more, 'Delete link', () =>
      act('content-unlink', link.tag, 'Link deleted here. It still opens for people who have it.'),
    );
    if (testable) linkTest(more, link, goal);
    return row;
  }
  /** Most platforms show us the text of a post. For the others the owner can say it. */
  function carrier(more, link, report) {
    const owner = link.posts.find((post) => post.by === 'owner');
    if (link.posts.some((post) => post.by === 'text')) {
      more.append(hint('We found this link in the text of the post.'));
      return;
    }
    const near = report.posts.filter(
      (post) => link.platform === 'other' || post.platform === link.platform,
    );
    if (!near.length && !owner) return;
    const choice = field(more, 'Which post has this link?', 'post-' + link.tag, [
      ['', link.posts.length && !owner ? 'The one with the same name' : 'Not chosen'],
      ...(owner && !near.some((post) => post.id === owner.id) ? [[owner.id, owner.title]] : []),
      ...near.slice(0, 50).map((post) => [post.id, post.title + ' · ' + shortDate(post.published)]),
    ]);
    choice.value = owner?.id ?? '';
    choice.onchange = () =>
      run(() => act('content-link-post', { tag: link.tag, post: choice.value || null }, 'Saved.'));
  }
  const places = (report) => {
    const chosen = new Map(report.accounts.map((a) => [a.platform, a.label]));
    for (const p of report.platforms) chosen.set(p.platform, p.label);
    for (const [id, label] of Object.entries(report.manual))
      if (id !== 'other') chosen.set(id, label);
    return [...chosen];
  };
  async function saveLink({ label, platform }, where) {
    const { url } = await api('content-link', { label, platform, ...where });
    changed();
    const copied = await navigator.clipboard.writeText(url).then(
      () => true,
      () => false,
    );
    await refresh(copied ? 'Link made and copied: ' + url : 'Link made: ' + url);
  }
  function linkFields(f, report, chosen, shared = false) {
    const fields = el('div', '', 'split');
    f.append(fields);
    field(fields, shared ? 'Which post is it in?' : 'Which post is it for?', 'label').maxLength =
      80;
    const where = field(
      fields,
      shared ? 'Where did you share it?' : 'Where will you share it?',
      'platform',
      [...places(report), ['other', 'Somewhere else']],
    );
    if (chosen && [...where.options].some((option) => option.value === chosen))
      where.value = chosen;
  }
  function review(report) {
    const section = box(area, 'Send somebody a short review');
    section.className = 'content-section';
    section.append(
      hint(
        'For a partner, coach or client. Change or delete what they should not see. Nothing is sent or published from here.',
      ),
    );
    const wrap = el('label', 'Your review');
    const input = el('textarea');
    input.rows = 14;
    input.value = reviewText(report, weeks);
    wrap.append(input);
    section.append(wrap);
    const status = hint('');
    status.setAttribute('role', 'status');
    button(section, 'Copy text', async () => {
      try {
        await navigator.clipboard.writeText(input.value);
        status.textContent = 'Copied. Paste it into an email or a message.';
      } catch {
        input.select();
        status.textContent = 'Your browser did not allow copying. The text is selected.';
      }
    });
    button(section, 'Download', () => download('review.txt', input.value, 'text/plain'));
    section.append(status);
  }
  /** Offered after "Done", so the new post can be compared with the one that worked. */
  function nextLink(report) {
    const { after, label, platform } = report.next;
    const section = box(area, 'Make the link for your next post');
    section.className = 'content-section';
    section.append(
      hint(
        'It leads to the same address as the link of “' +
          label +
          '”. After a week we show the ' +
          report.goal +
          ' of both, over the same number of days.',
      ),
    );
    const add = form(section, 'Make link', (v) => saveLink(v, { after }));
    linkFields(add.f, report, platform);
    add.end();
  }
  /** Most people have shared links before. Those posts should not start from nothing. */
  function keepLink(report) {
    const section = box(area, 'Count a link you already shared');
    section.className = 'content-section';
    section.append(
      hint(
        'For links with a campaign name (utm_campaign) of your own. The link stays as it is. ' +
          'If several posts use the same name, they are counted together.',
      ),
    );
    const add = form(section, 'Count this link', async (v) => {
      const { name, soon } = await api('content-link-keep', v);
      changed();
      await refresh(
        'We count “' +
          name +
          '” now. ' +
          (soon
            ? 'Results of the last four weeks appear in a few minutes.'
            : 'Results appear after the next update.'),
      );
    });
    linkFields(add.f, report, '', true);
    const target = field(add.f, 'The whole link, as it is in the post', 'url');
    target.placeholder = 'https://calendly.com/yourname/first-call?utm_campaign=spring';
    target.maxLength = 600;
    target.autocapitalize = 'off';
    target.spellcheck = false;
    add.end();
  }
  function makeLink(report) {
    const section = box(area, 'Make a link for a post');
    section.className = 'content-section';
    const add = form(section, 'Make link', (v) => saveLink(v, { url: v.url }));
    linkFields(add.f, report);
    // Most people send everybody to one booking page or form.
    const last = report.results.links[0]?.target ?? '';
    const target = field(add.f, 'Your booking page, form or shop', 'url', 'text', last);
    target.placeholder = 'https://calendly.com/yourname/first-call';
    target.maxLength = 600;
    target.autocapitalize = 'off';
    target.spellcheck = false;
    add.end();
  }
  function heard(report) {
    const section = box(area, 'Somebody told you how they found you');
    section.className = 'content-section';
    section.append(
      hint(
        'Ask “How did you hear about me?” in your form or first call. Enter only the number, never a name.',
      ),
    );
    const add = form(section, 'Save answer', (v) =>
      act(
        'content-heard',
        { week: v.week, place: v.place, count: Number(v.count) },
        'Answer saved.',
      ),
    );
    const fields = el('div', '', 'split');
    add.f.append(fields);
    field(fields, 'Where they found you', 'place', [
      ...Object.entries(report.heardPlaces),
      ...places(report),
    ]);
    const start = new Date(report.window.to + 'T12:00Z');
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    field(
      fields,
      'Week starting Monday',
      'week',
      Array.from({ length: 12 }, (_, i) => {
        const week = new Date(+start - i * 7 * 86400000).toISOString().slice(0, 10);
        return [week, shortDate(week)];
      }),
    );
    const count = field(fields, 'How many people', 'count', 'number', '1');
    count.min = 0;
    count.max = 10000;
    count.inputMode = 'numeric';
    add.end();
  }
  function reach(report) {
    const known = report.accounts.filter((a) => a.audience);
    if (!known.length) return;
    area.append(el('h3', 'Followers and subscribers'));
    for (const { label, name, handle, audience } of known) {
      const row = el('div', '', 'metric-row');
      const change = audience.since && audience.value - audience.since.value;
      row.append(
        el('strong', label + ' · ' + (name ?? handle)),
        el('span', amount(audience.value)),
        el(
          'small',
          audience.since
            ? (change > 0 ? '+' : '') + amount(change) + ' since ' + shortDate(audience.since.day)
            : 'First reading. Changes show from tomorrow.',
        ),
      );
      area.append(row);
    }
  }
  function posts(report) {
    const heading = el('div', '', 'growthHeading');
    heading.append(el('h3', 'Your posts'));
    area.append(heading);
    const controls = el('div', '', 'split');
    area.append(controls);
    const list = el('div', '', 'posts');
    if (filter && !report.platforms.some((p) => p.platform === filter)) filter = '';
    const which = field(
      controls,
      'Platform',
      'platform',
      [['', 'All platforms'], ...report.platforms.map((p) => [p.platform, p.label])],
      filter,
    );
    const sort = field(
      controls,
      'Order',
      'order',
      [
        ['newest', 'Newest first'],
        ['best', 'Best first'],
        ...(report.posts.some((p) => p.led?.count) ? [['led', 'Most ' + report.goal]] : []),
      ],
      order,
    );
    if (!sort.value) sort.value = order = 'newest';
    let shown = 15;
    function fill() {
      list.replaceChildren();
      const rows = report.posts.filter((p) => !filter || p.platform === filter);
      if (order === 'best') rows.sort((a, b) => (b.multiple ?? -1) - (a.multiple ?? -1));
      if (order === 'led') rows.sort((a, b) => (b.led?.count ?? -1) - (a.led?.count ?? -1));
      for (const post of rows.slice(0, shown)) {
        const row = postLine(el, post, report.platforms, report.goal);
        const edit = box(row, 'Edit');
        edit.className = 'post-edit';
        const topic = form(edit, 'Save', (v) =>
          act('content-topic', { id: post.id, ...v }, 'Post saved.'),
        );
        if (post.own) field(topic.f, 'Title', 'title', 'text', post.title).maxLength = 400;
        field(topic.f, 'Topic', 'topic', 'text', post.topic, true).maxLength = 60;
        topic.end();
        button(edit, 'Remove from library', () =>
          act(
            'content-remove',
            post.id,
            'Post removed from your library. The original is unchanged.',
          ),
        );
        list.append(row);
      }
      if (rows.length > shown)
        button(list, 'Show more', () => {
          shown += 30;
          fill();
        });
    }
    which.onchange = () => {
      filter = which.value;
      fill();
    };
    sort.onchange = () => {
      order = sort.value;
      fill();
    };
    fill();
    area.append(list);
    if (report.omitted) area.append(hint(report.omitted + ' older posts are not listed.'));
    button(area, 'Download all posts (CSV)', async () =>
      download('riscontro-posts.csv', (await api('content-file')).csv, 'text/csv'),
    );
  }
  function publicPage() {
    const section = box(area, 'Share your results');
    section.className = 'content-section';
    const body = el('div');
    section.append(body);
    // Most visits do not need it, so ask only when it opens.
    section.ontoggle = () => {
      if (section.open && !body.childElementCount) run(show);
    };
    async function show(note = '') {
      const { path, settings, choices, saved } = await api('content-page');
      body.replaceChildren();
      if (note) {
        const line = el('p', note, 'info');
        line.setAttribute('role', 'status');
        body.append(line);
      }
      if (path) {
        const link = el('a', location.origin + path);
        link.href = path;
        link.target = '_blank';
        link.rel = 'noopener';
        const live = el('p', 'Your page is public: ');
        live.append(link);
        body.append(live);
        button(body, 'Copy link', async () => {
          await navigator.clipboard.writeText(location.origin + path);
          await show('Link copied.');
        });
      }
      body.append(
        hint(
          'A page for clients or sponsors with your audience, typical results and best posts. ' +
            'Only people with the link can open it, and search engines are asked not to list it. ' +
            'Enquiries, bookings and sales are never shown.',
        ),
      );
      let live = true,
        preview = false;
      const page = form(body, path ? 'Update page' : 'Publish page', async (v) => {
        const publish = live,
          look = preview;
        [live, preview] = [true, false];
        const input = {
          name: v.name,
          intro: v.intro,
          link: v.link,
          days: Number(v.days),
          platforms: choices.filter((c) => v['show-' + c.id]).map((c) => c.id),
          followers: !!v.followers,
          best: !!v.best,
          live: publish,
        };
        await api('content-page-save', input);
        if (look) location.assign('/account/page');
        else
          await show(
            !publish
              ? 'Page turned off. The old link no longer works.'
              : path
                ? 'Page updated.'
                : 'Page published.',
          );
      });
      field(page.f, 'Name on the page', 'name', 'text', settings.name).maxLength = 80;
      field(
        page.f,
        'One or two sentences about you',
        'intro',
        'text',
        settings.intro,
        true,
      ).maxLength = 280;
      field(page.f, 'Contact link or email', 'link', 'text', settings.link, true).maxLength = 300;
      field(
        page.f,
        'Period',
        'days',
        [
          ['365', 'Last 12 months'],
          ['90', 'Last 90 days'],
        ],
        String(settings.days),
      );
      const which = el('fieldset', '', 'page-choices');
      which.append(el('legend', 'What to show'));
      page.f.append(which);
      for (const c of choices)
        field(
          which,
          c.label + (c.open ? '' : ' (your private numbers)'),
          'show-' + c.id,
          'checkbox',
          settings.platforms.includes(c.id),
        );
      field(which, 'Followers and subscribers', 'followers', 'checkbox', settings.followers);
      field(which, 'Best posts', 'best', 'checkbox', settings.best);
      page.end();
      const other = (label, set) => {
        const b = el('button', label, 'link');
        b.type = 'submit';
        // A handler that returns false would cancel the submission.
        b.onclick = () => void set();
        page.f.append(b);
      };
      if (path) other('Turn page off', () => (live = false));
      else
        other(
          saved ? 'Save and preview' : 'Preview first',
          () => ([live, preview] = [false, true]),
        );
    }
  }
  function accounts(report, open) {
    const section = box(area, 'Where you publish (' + report.accounts.length + ')');
    section.className = 'content-section';
    section.open = open || !report.accounts.length;
    for (const account of report.accounts) {
      const row = el('div', '', 'metric-row');
      row.append(
        el('strong', account.label + ' · ' + (account.name ?? account.handle)),
        el(
          'small',
          account.issue && account.issue !== 'retry'
            ? account.issue
            : account.checked
              ? 'Checked ' + new Date(account.checked).toLocaleString()
              : 'First check is waiting',
        ),
      );
      const { platform, handle } = account;
      button(row, 'Check now', () =>
        act('content-check', { platform, handle }, (r) => outcome(r, account.label)),
      );
      button(row, 'Remove ' + account.label, () =>
        act(
          'content-unfollow',
          { platform, handle },
          account.label + ' removed. Saved posts stay in your library.',
        ),
      );
      section.append(row);
    }
    const add = form(section, 'Add account', (v) =>
      act('content-follow', { platform: v.platform, handle: v.handle }, (r) => outcome(r, r.label)),
    );
    accountFields(add.f, report.available, { el, hint, field }, false, report.youtubeHandles);
    add.end();
    section.append(
      hint('We read public posts once a day. No password is needed and nothing is ever posted.'),
    );
  }
  function keyed(report) {
    if (!report.keyed.length) return;
    const section = box(area, 'Connect a newsletter or podcast tool');
    section.className = 'content-section';
    const add = form(section, 'Test and connect', (v) =>
      act('content-key', { platform: v.platform, key: v.key }, ({ accounts }) =>
        accounts.map(({ name, checked }) => outcome({ checked }, name)).join(' '),
      ),
    );
    const service = field(
      add.f,
      'Service',
      'platform',
      report.keyed.map((k) => [k.id, k.label]),
    );
    const key = field(add.f, 'API key', 'key', 'password');
    key.autocomplete = 'off';
    key.maxLength = 2000;
    const guide = hint('');
    add.f.append(guide);
    service.onchange = () => {
      const chosen = report.keyed.find((k) => k.id === service.value);
      guide.textContent =
        chosen.guide +
        (chosen.full
          ? ' This key could also make changes there. We only read with it, so create one just for this.'
          : '') +
        ' ' +
        chosen.state;
      key.value = '';
    };
    service.onchange();
    add.end();
    section.append(
      hint(
        'We test the key before saving it. It is stored encrypted, never shown again and deleted when you remove the account.',
      ),
    );
  }
  function importer(section, report) {
    const picker = field(section, 'Choose your export', 'posts', 'file', '', true);
    picker.accept = '.csv,.xlsx,.zip,.tsv,text/csv';
    const where = box(section, 'Where do I find the file?');
    const list = el('ul');
    for (const line of [
      'LinkedIn: Analytics, then Posts, then Export. The file holds your 50 strongest posts of the period. A single post’s analytics page has its own export with more detail.',
      'X: Analytics, then Content, then Download.',
      'YouTube: Studio, then Analytics, then Advanced mode, then Export.',
      'TikTok: Studio, then Analytics, then Content. Choose the longest period, then Download data.',
      'Instagram and Facebook: Meta Business Suite, then Insights, then Content, then Export. Choose lifetime totals.',
      'Newsletters and other tools: download any list with dates and titles. You match its columns once.',
    ])
      list.append(el('li', line));
    where.append(list);
    // Most visits import nothing, so load the file reader only when a file is chosen.
    let batches, importFields, readPosts;
    const next = el('div', '', 'import-next');
    next.setAttribute('aria-live', 'polite');
    section.append(next);
    let bytes;
    const confirm = (found) => {
      next.replaceChildren();
      const untitled = found.rows.filter((row) => !row.title).length;
      const skipped = Object.entries(found.skipped).map(([why, n]) => n + ' ' + why + ' left out');
      next.append(
        el('strong', found.source + ': ' + many(found.rows.length)),
        el('p', [shortDate(found.from) + ' to ' + shortDate(found.to), ...skipped].join(' · ')),
      );
      if (untitled)
        next.append(
          hint(
            many(untitled) +
              ' without text in this file. The date and link are kept, and you can add a title under Edit.',
          ),
        );
      const parts = batches(found.rows);
      button(next, 'Import ' + many(found.rows.length), async () => {
        let added = 0,
          updated = 0;
        for (const rows of parts) {
          const saved = await api('content-import', rows);
          added += saved.added;
          updated += saved.updated;
        }
        changed();
        await refresh(many(added, 'new post') + ', ' + amount(updated) + ' updated.');
      });
    };
    const match = (about) => {
      next.replaceChildren(
        el('strong', 'We don’t know this file yet'),
        el('p', 'Match its columns. We filled in what we could.'),
      );
      const m = form(next, 'Continue', async (v) => {
        const places = {};
        for (const key of importFields) if (v[key] !== '') places[key] = Number(v[key]);
        confirm(
          await readPosts(bytes, { sheet: about.sheet, platform: v.platform, columns: places }),
        );
      });
      const fields = el('div', '', 'split');
      m.f.append(fields);
      field(fields, 'Platform', 'platform', Object.entries(report.manual));
      const choices = about.headers.flatMap((name, i) =>
        name ? [[String(i), about.example[i] ? name + ' · ' + about.example[i] : name]] : [],
      );
      const names = {
        date: 'Published',
        title: 'Title',
        url: 'Link',
        topic: 'Topic',
        format: 'Format',
        views: 'Views or opens',
        likes: 'Likes',
        comments: 'Comments',
        shares: 'Shares',
        clicks: 'Clicks',
        engagements: 'All interactions',
      };
      for (const key of importFields)
        field(
          fields,
          names[key],
          key,
          [['', 'Not in this file'], ...choices],
          about.guess[key] === undefined ? '' : String(about.guess[key]),
          true,
        );
      m.end();
    };
    picker.onchange = () =>
      run(async () => {
        next.replaceChildren();
        const chosen = picker.files[0];
        if (!chosen) return;
        if (chosen.size > 8 * 1024 * 1024) throw Error('Choose a file up to 8 MB.');
        ({ batches, importFields, readPosts } = await import('./content-import.js'));
        bytes = new Uint8Array(await chosen.arrayBuffer());
        const found = await readPosts(bytes);
        if (found.rows) confirm(found);
        else match(found);
      });
  }
  function manual(report, open) {
    const section = box(area, 'LinkedIn, Instagram, newsletters and other places');
    section.className = 'content-section';
    section.open = open;
    section.append(
      hint(
        'These platforms don’t share your numbers publicly, but they let you download them. Choose the file here. Importing a post again updates its counts.',
      ),
    );
    importer(section, report);
    const typed = box(section, 'Type in one post');
    const one = form(typed, 'Save post', async (v) => {
      const row = { date: v.date, platform: v.platform, title: v.title };
      for (const key of ['url', 'topic']) if (v[key].trim()) row[key] = v[key].trim();
      for (const key of Object.keys(metricNames)) if (v[key] !== '') row[key] = Number(v[key]);
      await act('content-import', [row], (r) => (r.added ? 'Post saved.' : 'Post updated.'));
    });
    const fields = el('div', '', 'split');
    one.f.append(fields);
    field(fields, 'Platform', 'platform', Object.entries(report.manual));
    field(fields, 'Published', 'date', 'date', report.window.to).max = report.window.to;
    field(fields, 'Title or first line', 'title').maxLength = 400;
    field(fields, 'Link (optional)', 'url', 'url', '', true);
    field(fields, 'Topic (optional)', 'topic', 'text', '', true).maxLength = 60;
    const numbers = el('div', '', 'counts');
    for (const [key, label] of [
      ['views', 'Views or opens'],
      ['likes', 'Likes'],
      ['comments', 'Comments'],
      ['shares', 'Shares'],
      ['clicks', 'Clicks'],
    ]) {
      const input = field(numbers, label, key, 'number', '', true);
      input.min = 0;
      input.inputMode = 'numeric';
    }
    one.f.append(numbers);
    one.end();
    button(section, 'Get the CSV template', () =>
      download('posts.csv', contentTemplate, 'text/csv'),
    );
  }
  area.append(hint('Reading your library…'));
  run(() => refresh());
}
export function accountFields(
  target,
  available,
  { el, hint, field },
  optional = false,
  handles = false,
) {
  const fields = el('div', '', 'split');
  target.append(fields);
  const platform = field(
    fields,
    'Where do you publish?',
    'platform',
    [['', 'Find it from my link'], ...available.map((p) => [p.id, p.label])],
    '',
    true,
  );
  const handle = field(fields, 'Your profile link', 'handle', 'text', '', optional);
  handle.maxLength = 300;
  handle.autocapitalize = 'off';
  handle.spellcheck = false;
  const note = hint('');
  target.append(note);
  const update = () => {
    const p = available.find((entry) => entry.id === platform.value);
    handle.labels[0].firstChild.textContent = p ? 'Your account' : 'Your profile link';
    if (!p) {
      handle.placeholder = 'yourname.com or bsky.app/profile/yourname';
      note.textContent =
        'Your own website, blog or podcast feed, or your profile on ' +
        available
          .filter((entry) => entry.id !== 'website')
          .map((entry) => entry.label)
          .join(', ') +
        '.';
      return;
    }
    const named = handles && p.id === 'youtube';
    handle.placeholder = named ? '@yourname' : p.example;
    note.textContent =
      (named ? 'Channel @name, link or ID' : p.handle) +
      '. ' +
      (p.id === 'youtube' && !named
        ? 'On your channel page open More, then Share channel and Copy channel ID. '
        : '') +
      (p.counts.length
        ? 'Includes ' + p.counts.join(', ') + '.'
        : p.label + ' shares titles and dates, not counts. Import a file to add them.') +
      (p.state ? ' ' + p.state : '');
  };
  platform.onchange = update;
  update();
}
