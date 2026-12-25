import { repairTools } from './repair.js';
import { weeklyOpportunity, acquisition, dailyCSV, profileRows } from './acquisition.js';
import { tools } from './insights.js';
import { netlifyTotals } from './netlify.js';
import { accountFields, contentPanel } from './content.js';
// Four sections. A section with one page has no second row.
const sections = {
  home: ['overview', 'review', 'trends', 'acquisition', 'portfolio'],
  content: ['content'],
  sources: ['connections', 'imports', 'campaigns'],
  account: ['settings', 'spaces'],
};
const labels = {
  en: {
    home: 'Home',
    content: 'Content',
    sources: 'Sources',
    account: 'Settings',
    overview: 'Overview',
    review: 'Weekly review',
    trends: 'Trends',
    acquisition: 'Acquisition',
    portfolio: 'Portfolio',
    connections: 'Connections',
    imports: 'Import data',
    campaigns: 'Campaigns',
    settings: 'Preferences',
    spaces: 'Workspaces',
  },
  it: {
    home: 'Home',
    content: 'Contenuti',
    sources: 'Fonti',
    account: 'Impostazioni',
    overview: 'In breve',
    review: 'Riepilogo',
    trends: 'Tendenze',
    acquisition: 'Acquisizione',
    portfolio: 'Panoramica',
    connections: 'Connessioni',
    imports: 'Importa dati',
    campaigns: 'Campagne',
    settings: 'Preferenze',
    spaces: 'Spazi di lavoro',
  },
  de: {
    home: 'Start',
    content: 'Inhalte',
    sources: 'Quellen',
    account: 'Konto',
    overview: 'Auf einen Blick',
    review: 'Wochenbericht',
    trends: 'Trends',
    acquisition: 'Akquisition',
    portfolio: 'Übersicht',
    connections: 'Verbindungen',
    imports: 'Datenimport',
    campaigns: 'Kampagnen',
    settings: 'Einstellungen',
    spaces: 'Arbeitsbereiche',
  },
  fr: {
    home: 'Accueil',
    content: 'Contenus',
    sources: 'Sources',
    account: 'Réglages',
    overview: 'En bref',
    review: 'Bilan',
    trends: 'Tendances',
    acquisition: 'Acquisition',
    portfolio: 'Portefeuille',
    connections: 'Connexions',
    imports: 'Importer',
    campaigns: 'Campagnes',
    settings: 'Préférences',
    spaces: 'Espaces de travail',
  },
  es: {
    home: 'Inicio',
    content: 'Contenidos',
    sources: 'Fuentes',
    account: 'Ajustes',
    overview: 'En breve',
    review: 'Resumen semanal',
    trends: 'Tendencias',
    acquisition: 'Adquisición',
    portfolio: 'Panorama',
    connections: 'Conexiones',
    imports: 'Importar datos',
    campaigns: 'Campañas',
    settings: 'Preferencias',
    spaces: 'Espacios de trabajo',
  },
  pt: {
    home: 'Início',
    content: 'Conteúdos',
    sources: 'Fontes',
    account: 'Configurações',
    overview: 'Em resumo',
    review: 'Resumo semanal',
    trends: 'Tendências',
    acquisition: 'Aquisição',
    portfolio: 'Panorama',
    connections: 'Conexões',
    imports: 'Importar dados',
    campaigns: 'Campanhas',
    settings: 'Preferências',
    spaces: 'Espaços de trabalho',
  },
};
const sectionOf = (page) => Object.keys(sections).find((key) => sections[key].includes(page));
// Returns our own page name, never the text from the address bar.
const known = (text) =>
  Object.values(sections)
    .flat()
    .find((page) => page === text) ?? 'overview';
let selected = known(location.hash.slice(1));
let show;
/** Used by links outside the panel, and by the browser's back button. */
export const openPage = (page) => show?.(page);
window.addEventListener('hashchange', () => {
  const page = known(location.hash.slice(1));
  if (page !== selected) show?.(page);
});
const names = {
  ga4: 'Google Analytics 4',
  channel: 'GA4 channel',
  profile: 'Google Business Profile',
  github: 'GitHub response queue',
  pages: 'Search pages',
  linkedin: 'LinkedIn Page mentions',
  youtube: 'YouTube mentions',
  sponsors: 'GitHub Sponsors',
  forms: 'Contact forms',
  netlify: 'Netlify Forms',
  cal: 'Cal.com',
  calcom: 'Cal.com bookings',
  calendly: 'Calendly',
  typeform: 'Typeform',
  tally: 'Tally',
  gumroad: 'Gumroad',
  acuity: 'Acuity',
  jotform: 'Jotform',
  fillout: 'Fillout',
  hubspot: 'HubSpot contacts',
  eventbrite: 'Eventbrite',
  polar: 'Polar',
  savvycal: 'SavvyCal',
  tidycal: 'TidyCal',
  luma: 'Luma',
  teachable: 'Teachable',
  opencollective: 'Open Collective',
  stripelinks: 'Stripe Payment Links',
  paddle: 'Paddle',
  kofi: 'Ko-fi',
  buymeacoffee: 'Buy Me a Coffee',
  payhip: 'Payhip',
  dependents: 'Package dependents',
  health: 'Website health',
  mailchimp: 'Mailchimp',
  stripe: 'Stripe',
  plausible: 'Plausible',
  matomo: 'Matomo',
  umami: 'Umami',
  bing: 'Bing',
  campaign: 'Campaign',
};
const title = (key) => names[key] ?? key.replaceAll('_', ' ');
const el = (tag, content = '', style = '') => {
  const n = document.createElement(tag);
  n.textContent = content;
  n.className = style;
  return n;
};
const hint = (t) => el('p', t, 'hint');
const box = (parent, heading) => {
  const d = el('details');
  d.append(el('summary', heading));
  parent.append(d);
  return d;
};
function field(target, label, name, type = 'text', value = '', optional = false) {
  const wrap = el('label', label);
  const input = el(Array.isArray(type) ? 'select' : 'input');
  input.name = name;
  if (Array.isArray(type))
    for (const entry of type) {
      const [v, t] = Array.isArray(entry) ? entry : [entry, entry];
      input.append(new Option(t, v));
    }
  else input.type = type;
  input.required = !optional;
  if (type === 'checkbox') {
    input.checked = !!value;
    input.required = false;
    wrap.className = 'toggle';
  } else if (value !== '') input.value = value;
  wrap.append(input);
  target.append(wrap);
  return input;
}
function download(name, data, type = 'application/json') {
  const link = el('a');
  link.download = name;
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
}
export function workspace(model, request, load, run, resume) {
  const root = document.getElementById(model.kind ? 'workspaceTools' : 'sharedArea');
  root.replaceChildren();
  const p = model.portal,
    r = model.review;
  const api = (action, value) =>
    request(
      ['audit', 'import', 'repair', 'package-history', 'content-import'].includes(action)
        ? 'totals'
        : 'tools',
      {
        action,
        value,
        ...(action === 'import' ? { compact: true } : {}),
      },
    );
  const save = async (action, value, message) => {
    const result = await api(action, value);
    await load(typeof message === 'function' ? message(result) : message);
  };
  function button(parent, label, fn, style = 'link') {
    const b = el('button', label, style);
    b.type = 'button';
    b.onclick = () =>
      run(async () => {
        b.disabled = true;
        try {
          await fn();
        } finally {
          b.disabled = false;
        }
      });
    parent.append(b);
    return b;
  }
  function form(parent, label, fn) {
    const f = el('form');
    parent.append(f);
    const end = () => f.append(el('button', label));
    f.onsubmit = (e) => {
      e.preventDefault();
      const values = Object.fromEntries(new FormData(f));
      run(() => fn(values), f);
    };
    return { f, end };
  }
  function shared(panel) {
    const area = el('div');
    button(panel, 'View reports shared with me', async () => {
      const result = await api('shared');
      area.replaceChildren();
      if (!result.reports.length) area.append(hint('No shared reports yet.'));
      for (const report of result.reports)
        area.append(
          el('h3', report.name),
          hint('Week of ' + report.week),
          ...report.lines.map((t) => el('p', t)),
        );
    });
    panel.append(area);
  }
  if (!p) {
    shared(root);
    return;
  }
  const set = p.settings;
  const nav = el('nav', '', 'main-nav'),
    pages = el('nav', '', 'work-nav'),
    panel = el('section', '', 'card work-panel');
  nav.setAttribute('aria-label', 'Workspace');
  panel.id = 'activePanel';
  panel.hidden = true;
  const words = labels[set.language] ?? labels.en;
  const repair = repairTools({
    el,
    hint,
    field,
    button,
    form,
    download,
    api,
    refresh: (state, saved, label) =>
      load('', { state, saved, label, workspace: p.id, tool: selected }),
  });
  const views = tools({ api, save, button, field, form, download, model, open, repair });
  function display(key, draw) {
    const area = el('div');
    area.append(hint('Reading saved data…'));
    panel.append(area);
    run(async () => {
      try {
        const data = await api(key);
        if (!area.isConnected) return;
        area.replaceChildren();
        draw(area, data);
        if (resume?.workspace === p.id && resume.tool === key) {
          // Restore the exact report if the dates and milestone still exist.
          const { state, saved, label } = resume;
          resume = undefined;
          let restored = true;
          for (const [name, value, caption] of state) {
            const field = [...area.querySelectorAll('.trend-controls select')].find(
              (s) => s.name === name,
            );
            const option =
              field &&
              [...field.options].find(
                (o) => o.value === value && o.textContent === caption && !o.disabled,
              );
            if (!option) {
              restored = false;
              break;
            }
            if (field.value !== value) {
              field.value = value;
              field.dispatchEvent(new Event('change'));
            }
          }
          const outcome = el(
            'p',
            saved +
              (saved === 1 ? ' reading saved' : ' readings saved') +
              ' · ' +
              label +
              (restored ? '' : '. Check the date range. The selection has changed.'),
            'info',
          );
          outcome.tabIndex = -1;
          outcome.setAttribute('role', 'status');
          area.prepend(outcome);
          outcome.focus();
        }
      } catch (error) {
        area.replaceChildren(hint('Could not read the saved report. Reopen this panel to retry.'));
        throw error;
      }
    });
  }
  const actions = {
    overview: undefined,
    content: () =>
      contentPanel(panel, {
        api,
        el,
        hint,
        box,
        field,
        button,
        form,
        download,
        run,
        weeks: r?.weeks ?? [],
        changed: () => {
          stale = true;
        },
      }),
    review,
    trends: () => display('trends', views.trends),
    portfolio: () => display('portfolio', views.board),
    connections,
    imports,
    acquisition: (focus) =>
      display('acquisition', (area, data) =>
        acquisition(
          area,
          data,
          { el, hint, field, button, download, model, open, api, repair },
          focus,
        ),
      ),
    campaigns,
    spaces,
    settings,
  };
  // Content edits change the numbers on Home. Read them again on the way back.
  let stale = false;
  // Experts and creators see a page about websites or packages only once it has something to show.
  const busy = p.signals.length > 0 || p.mappings.length > 0;
  const usable = (page) =>
    page === 'campaigns'
      ? !!model.host
      : model.kind !== 'creator' ||
        (page === 'review' || page === 'trends'
          ? busy || !!p.pair
          : page === 'portfolio'
            ? p.spaces.length > 1
            : page !== 'acquisition');
  for (const key of Object.keys(sections)) {
    const b = button(nav, words[key], () => open(sections[key][0]), '');
    b.dataset.section = key;
  }
  root.append(nav, pages);
  const news = el('div');
  news.dataset.page = 'overview';
  root.append(news, panel);
  const next = model.kind === 'creator' ? undefined : weeklyOpportunity(p.signals, set, r);
  if (next) {
    const highlight = el('article', '', 'acquisition-notice');
    highlight.lang = set.language;
    highlight.append(
      el('strong', next.title),
      el('p', next.label),
      el(
        'div',
        next.pick.prior.toLocaleString(set.language) +
          ' → ' +
          next.pick.recent.toLocaleString(set.language),
        'board-totals',
      ),
      el('p', next.tip),
    );
    button(highlight, next.compare, () => open('acquisition', next.pick));
    news.append(highlight);
  }
  // Home already says the same to a creator, with buttons to answer.
  if (r?.digest && set.language !== 'en' && model.kind !== 'creator') {
    const banner = el('article', '', 'work-brief');
    banner.lang = set.language;
    banner.append(el('strong', r.digest.subject), ...r.digest.lines.map((t) => el('p', t)));
    news.append(banner);
  }
  function open(key, focus) {
    selected = usable(key) ? known(key) : 'overview';
    const section = sectionOf(selected);
    for (const b of nav.children)
      if (b.dataset.section === section) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    const siblings = sections[section].filter(usable);
    pages.replaceChildren();
    pages.hidden = siblings.length < 2;
    pages.setAttribute('aria-label', words[section]);
    for (const page of siblings) {
      const b = button(pages, words[page], () => open(page), '');
      if (page === selected) b.setAttribute('aria-current', 'page');
    }
    for (const block of document.querySelectorAll('[data-page]'))
      block.hidden = block.dataset.page !== selected;
    if (location.hash.slice(1) !== selected && (location.hash || selected !== 'overview'))
      history.pushState(null, '', '#' + selected);
    if (stale && selected !== 'content') {
      run(() => load());
      return;
    }
    panel.replaceChildren();
    panel.hidden = selected === 'overview';
    const draw = Object.hasOwn(actions, selected) ? actions[selected] : undefined;
    if (typeof draw === 'function') {
      panel.append(el('h2', words[selected]));
      draw(focus);
    }
  }
  show = open;
  open(selected);
  function reportCard(parent, entry) {
    if (!entry.report) return;
    parent.append(hint(entry.report.date + ' · ' + entry.report.note));
    for (const item of entry.report.items) {
      const row = el('div', '', 'metric-row');
      if (item.url) {
        const link = el('a', item.name);
        link.href = item.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        row.append(link);
      } else row.append(el('strong', item.name));
      row.append(el('span', item.detail));
      if (['linkedin', 'youtube'].includes(entry.source)) {
        button(row, item.kept ? 'Remove from saved' : 'Save for 7 days', () =>
          save(
            'hide',
            { source: entry.source, url: item.url, keep: !item.kept },
            item.kept ? 'Removed from saved links.' : 'Link saved for seven days.',
          ),
        );
        button(row, 'Dismiss for 7 days', () =>
          save('hide', { source: entry.source, url: item.url }, 'Match dismissed.'),
        );
      }
      parent.append(row);
    }
  }
  function series(parent, items, local = true) {
    if (!items.length) {
      parent.append(
        hint('No readings for these weeks yet. Import daily totals or connect a source.'),
      );
      return;
    }
    parent.append(
      hint(
        'Previous week → last week. Each figure includes only reported days. Comparisons need seven days in each week.',
      ),
    );
    for (const s of items) {
      const row = el('div', '', 'metric-row');
      const metric = title(s.source) + ' · ' + title(s.metric) + (s.tag ? ' · ' + s.tag : '');
      row.append(
        el('strong', metric),
        el('span', (s.prior ?? '—') + ' → ' + (s.recent ?? '—')),
        el(
          'small',
          s.priorDays +
            '/7 → ' +
            s.recentDays +
            '/7 days' +
            (s.change != null ? ' · ' + (s.change > 0 ? '+' : '') + s.change : ''),
        ),
      );
      parent.append(row);
      const usable =
        (((s.source === 'ga4' && s.metric === 'sessions') ||
          (s.source === 'matomo' && s.metric === 'visits')) &&
          model.source === 'manual') ||
        ((s.source === 'forms' || s.source === 'netlify') && s.metric === model.goal) ||
        (['cal', 'calcom', 'calendly', 'acuity', 'savvycal', 'tidycal'].includes(s.source) &&
          model.goal === 'bookings' &&
          s.metric === 'bookings') ||
        ([
          'typeform',
          'tally',
          'jotform',
          'fillout',
          'hubspot',
          'gumroad',
          'polar',
          'eventbrite',
          'luma',
          'teachable',
          'opencollective',
          'stripelinks',
          'paddle',
        ].includes(s.source) &&
          s.metric === model.goal) ||
        (s.source === 'plausible' && s.metric === 'goals');
      if (local && r && model.host && s.recentDays === 7 && usable) {
        const input = { source: s.source, metric: s.metric, tag: s.tag, from: r.window.from };
        button(row, 'Review for check-in', async () => {
          const plan = await api('week', input);
          if (!plan.count) {
            row.append(hint('This week already has a value. Your check-in stays unchanged.'));
            return;
          }
          button(
            row,
            'Use ' +
              s.recent +
              ' as ' +
              (['visits', 'sessions'].includes(s.metric) ? 'visits' : model.goal),
            () => save('week', { ...input, confirm: plan.fingerprint }, 'Week updated.'),
            '',
          );
        });
      }
      if (local && r && model.host && usable) {
        const editor = box(row, 'Fill missing weeks');
        editor.append(
          hint(
            'Choose a starting Monday. Only weeks with seven reports can fill a blank. Earlier and manually saved values stay in place. This replaces any automatic mapping for this measure.',
          ),
        );
        const m = form(editor, 'Use this source', (v) =>
          save(
            'map',
            { ...v, source: s.source, metric: s.metric, tag: s.tag },
            'Automatic fill scheduled.',
          ),
        );
        field(m.f, 'Start Monday', 'starts', 'date', r.window.from);
        m.end();
      }
    }
  }
  function review() {
    if (r) panel.append(el('h3', r.window.from + ' – ' + r.window.to));
    if (r && !model.host) panel.append(...r.lines.slice(0, 3).map((line) => el('p', line)));
    if (r?.digest) {
      const summary = el('div', '', 'info');
      summary.lang = set.language;
      summary.append(...r.digest.lines.map((t) => el('p', t)));
      panel.append(summary);
    }
    if (p.pair) {
      panel.append(el('h3', p.pair.label + ' · same week'), ...p.pair.lines.map((t) => el('p', t)));
      for (const item of p.pair.releases) panel.append(hint(item.date + ' · ' + item.title));
      if (p.pair.signals.length) series(panel, p.pair.signals, false);
      panel.append(
        hint(
          'Activity on different sources is compared separately. These counts cannot establish a conversion.',
        ),
      );
    }
    for (const item of r?.releases ?? []) panel.append(hint(item.date + ' · ' + item.title));
    for (const entry of p.reports)
      if (entry.report) {
        panel.append(el('h3', title(entry.source)));
        if (entry.issue || !entry.enabled || !entry.available)
          panel.append(
            hint('Previous report. Collection is off or waiting for a successful check.'),
          );
        reportCard(panel, entry);
      }
    panel.append(el('h3', 'Source totals'));
    if (p.signals.some((s) => s.source === 'cal'))
      panel.append(
        hint(
          'Booking activity is shown on the event date. Appointment day groups those same events by the planned date. Do not add these together.',
        ),
      );
    for (const mapping of p.mappings) {
      panel.append(
        hint(
          'Automatic ' +
            mapping.field +
            ' · ' +
            title(mapping.source) +
            ' / ' +
            title(mapping.metric) +
            ' from ' +
            mapping.starts,
        ),
      );
      button(panel, 'Stop filling ' + mapping.field, () =>
        save('unmap', mapping.field, 'Automatic fill stopped.'),
      );
    }
    series(panel, p.signals);
    panel.append(
      hint(
        'Payment values are in currency minor units. Campaign and email results are separate from visits. A missing day is unknown.',
      ),
    );
    const months = el('div');
    button(panel, 'Monthly totals and corrections', async () => {
      const data = await api('months');
      months.replaceChildren(el('h3', 'Reported days only'));
      if (!data.rows.length) months.append(hint('No daily data yet.'));
      for (const s of data.rows)
        months.append(
          hint(
            [
              s.month,
              title(s.source),
              title(s.metric),
              s.tag,
              s.total + ' over ' + s.days + ' reported days',
            ]
              .filter(Boolean)
              .join(' · '),
          ),
        );
      if (data.edits.length) months.append(el('h3', 'Latest corrections'));
      for (const e of data.edits)
        months.append(
          hint(
            [
              e.day,
              title(e.source),
              e.metric,
              e.tag,
              'previously ' + e.prior,
              new Date(e.revision).toLocaleDateString(),
            ]
              .filter(Boolean)
              .join(' · '),
          ),
        );
    });
    panel.append(months);
  }
  function connections() {
    panel.append(
      hint(
        'Only sources authorized for this workspace are available. Turning one on starts a scheduled check. Previous readings are kept if a check fails.',
      ),
    );
    if (p.google && !set.stop) {
      panel.append(
        el('h3', 'Google Search Console'),
        hint(
          'Allow read access for https://' +
            model.host +
            '/. The first report covers up to 12 complete weeks. Only the matching URL-prefix property is used.',
        ),
      );
      button(
        panel,
        p.personalGoogle ? 'Reconnect Google' : 'Authorize Google',
        async () => location.assign((await api('google')).url),
        '',
      );
      if (p.personalGoogle)
        button(panel, 'Revoke Google access', () => save('revoke', {}, 'Google access revoked.'));
      if (p.personalGoogle) {
        const area = el('div');
        button(panel, 'Preview search totals', async () => {
          const { weeks } = await api('search-preview');
          area.replaceChildren(
            hint(
              weeks.length +
                ' complete weeks found. Pacific calendar. No weeks saved yet by this preview.',
            ),
          );
          for (const row of weeks)
            area.append(
              hint(
                row.from +
                  ' · ' +
                  row.discovery[0] +
                  ' impressions · ' +
                  row.discovery[1] +
                  ' clicks',
              ),
            );
          if (!model.discovery?.some((s) => s.enabled))
            button(
              area,
              'Start daily imports',
              async () => {
                await request('discovery', { source: 'search', enabled: true });
                await load('Daily search totals enabled.');
              },
              '',
            );
        });
        panel.append(area);
      }
    }
    if (set.stop) {
      button(panel, 'Allow new connections', () =>
        save('allow', {}, 'You can now reconnect sources. Resume background checks separately.'),
      );
      return;
    }
    ownAccounts();
    if (!p.reports.length)
      panel.append(
        hint(
          p.keys || model.kind === 'creator'
            ? 'Nothing connected yet. Add public accounts under Content, or start with Import data.'
            : 'Ask your operator to enable a provider or start with Import data.',
        ),
      );
    for (const entry of p.reports) {
      const section = el('article', '', 'collection-row'),
        header = el('div', '', 'growthHeading');
      header.append(el('strong', title(entry.source)));
      const source = entry.source;
      section.append(header);
      if (source === 'health') {
        section.append(hint('Use Import data to review a site audit.'));
      } else if (entry.enabled)
        button(header, 'Disconnect ' + title(source), () =>
          save('connect', { source, enabled: false }, 'Disconnected.'),
        );
      else if (entry.available) {
        if (source === 'dependents') {
          const { f, end } = form(section, 'Track package version', (v) =>
            save('connect', { source, enabled: true, version: v.version }, 'Version queued.'),
          );
          field(f, 'Exact package version', 'version');
          end();
        } else
          button(
            header,
            'Connect ' + title(source),
            () => save('connect', { source, enabled: true }, 'Check queued.'),
            '',
          );
      }
      if (source === 'linkedin' && entry.enabled) {
        section.append(
          hint(
            entry.push
              ? 'Listening for signed Page mentions. Your operator manages the LinkedIn subscription.'
              : 'One-time Page history. Use recovery only to check missed notifications.',
          ),
        );
        if (!entry.push)
          button(section, 'Recover missed mentions', () =>
            save('connect', { source, enabled: true }, 'Recovery queued.'),
          );
      }
      if (source !== 'health')
        section.append(
          el(
            'p',
            !entry.available
              ? 'Grant unavailable'
              : !entry.enabled
                ? 'Off'
                : model.paused
                  ? 'Paused'
                  : entry.waiting
                    ? 'Waiting for provider capacity. Saved readings remain available.'
                    : entry.issue
                      ? source === 'linkedin'
                        ? 'Check access and request recovery.'
                        : 'Waiting for another check. Prior data retained.'
                      : entry.checked
                        ? 'Last checked ' + new Date(entry.checked).toLocaleString()
                        : entry.push
                          ? 'Waiting for a mention'
                          : 'Queued',
            'tools-status',
          ),
        );
      if (entry.enabled && entry.available && !model.paused && entry.nextCheck) {
        section.append(
          hint(
            entry.nextCheck <= Date.now()
              ? 'Due now. Checks run in queue order.'
              : 'Next check no earlier than ' + new Date(entry.nextCheck).toLocaleString() + '.',
          ),
        );
      }
      reportCard(section, entry);
      panel.append(section);
    }
    const identifier = el('p');
    identifier.append(el('code', p.id));
    panel.append(hint('Workspace ID for server integrations'), identifier);
    button(panel, 'Refresh connections', () => load('Connection status updated.'));
  }
  function ownAccounts() {
    if (p.googleAnalytics) {
      panel.append(el('h3', 'Google Analytics'));
      const { pending } = p.googleAnalytics;
      if (pending) {
        const pick = form(panel, 'Use this property', (v) =>
          save('ga-property', v.property, 'Google Analytics connected. The first check is queued.'),
        );
        field(
          pick.f,
          'Property for ' + model.host,
          'property',
          pending.map((entry) => [entry.id, entry.name + ' · ' + entry.id]),
        );
        pick.end();
      } else {
        panel.append(hint('Read daily sessions and key events. Read access only.'));
        button(
          panel,
          p.keys?.saved.includes('ga4') ? 'Reconnect Google Analytics' : 'Connect Google Analytics',
          async () => location.assign((await api('ga-connect')).url),
          '',
        );
      }
    }
    if (!p.keys) return;
    const hook = (source) => location.origin + '/hooks/' + source + '/' + p.id;
    for (const source of p.keys.saved) {
      const row = el('div', '', 'metric-row');
      const calls = p.keys.calls.includes(source);
      row.append(
        el('strong', title(source)),
        el('small', calls ? 'Waits for payments' : 'Your own key, stored encrypted'),
      );
      if (calls) {
        const address = field(row, 'Webhook address', 'hook-' + source, 'text', hook(source));
        address.readOnly = true;
        address.onfocus = () => address.select();
      }
      button(row, 'Forget ' + title(source) + ' key', () =>
        save('forget-key', source, 'Key deleted. Saved readings stay in place.'),
      );
      panel.append(row);
    }
    const section = box(panel, 'Add your own account');
    section.append(
      hint('We test the key once before saving it. It is encrypted and never shown again.'),
    );
    const add = form(section, 'Test and save', (v) =>
      save('key', v, (result) =>
        result.waits
          ? title(v.source) +
            ' saved. Copy its webhook address from the list above into ' +
            title(v.source) +
            '.'
          : result.fills
            ? title(v.source) +
              ' connected. It fills weeks you have not entered yourself. Your own numbers stay.'
            : title(v.source) + ' connected. The first check is queued.',
      ),
    );
    const source = field(
      add.f,
      'Service',
      'source',
      p.keys.available.map((key) => [key, title(key)]),
    );
    const area = el('div');
    add.f.append(area);
    const guides = {
      plausible: 'Create a Stats API key in Plausible under Settings, API keys.',
      umami: 'Create an API key in Umami Cloud. The website ID is in the website settings.',
      stripe:
        'Create a restricted key with read access to balance transactions only. Full secret keys are refused.',
      calcom: 'In Cal.com open Settings, then Security, and create an API key.',
      calendly:
        'In Calendly open Developer tools and create a personal access token. Allow only users:read and scheduled_events:read.',
      typeform: 'In Typeform open your profile, then Personal tokens. Allow only Responses: Read.',
      tally: 'In Tally open Settings, then API keys.',
      gumroad:
        'In Gumroad open Settings, then Advanced, create an application and generate a token.',
      acuity: 'In Acuity open Integrations, then API, and view your credentials.',
      jotform: 'In Jotform open Settings, then API, and create a key with Read Access.',
      fillout: 'In Fillout open Settings, then Developer, and copy the API key.',
      hubspot:
        'In HubSpot create a private app with one permission, crm.objects.contacts.read, and copy its token. We count new contacts a day.',
      eventbrite:
        'In Eventbrite open Account settings, then Developer links, then API keys, and copy the private token.',
      polar: 'In Polar create an organization access token with orders:read only.',
      savvycal:
        'In SavvyCal open Settings, then Developer settings, and create a personal access token.',
      tidycal:
        'In TidyCal open Integrations, Advanced, Manage API keys, and create a personal token.',
      luma: 'In Luma open the settings of your calendar, then API keys. A key covers one calendar.',
      teachable: 'In Teachable open Settings, then API, and create a key.',
      opencollective:
        'Paste the address of your public page. No key is needed. We count new contributions.',
      stripelinks:
        'In Stripe create a restricted key with read access to Checkout Sessions only. We count paid orders through your payment links.',
      paddle:
        'In Paddle open Developer tools, then Authentication, and create an API key with transaction read access only.',
      kofi: 'In Ko-fi open More, then API, then Webhooks, and copy the verification token.',
      buymeacoffee:
        'In Buy Me a Coffee open Integrations, create a webhook and copy its signing secret.',
      payhip:
        'In Payhip open Settings, then Developer, and copy the API key. We keep only a fingerprint of it.',
      slack: 'Create an incoming webhook for one channel. Alerts go there instead of email.',
    };
    source.onchange = () => {
      area.replaceChildren(
        hint([guides[source.value], p.keys.states?.[source.value]].filter(Boolean).join(' ')),
      );
      if (source.value === 'opencollective') field(area, 'Public page', 'page');
      else {
        const key = field(
          area,
          source.value === 'slack' ? 'Webhook address' : 'Key',
          'key',
          'password',
        );
        key.autocomplete = 'off';
        key.maxLength = 2000;
      }
      if (source.value === 'plausible') {
        field(
          area,
          'Reporting time zone',
          'timezone',
          'text',
          Intl.DateTimeFormat().resolvedOptions().timeZone,
        );
        field(area, 'Goal name (optional)', 'goal', 'text', '', true).maxLength = 80;
      }
      if (source.value === 'umami') field(area, 'Website ID', 'website');
      if (source.value === 'acuity') field(area, 'User ID', 'user').inputMode = 'numeric';
      if (['typeform', 'tally', 'jotform', 'fillout'].includes(source.value))
        field(area, 'Form link', 'form');
      if (['jotform', 'fillout'].includes(source.value))
        field(area, 'Where your account is kept', 'region', [
          ['us', 'Standard (US)'],
          ['eu', 'Europe'],
        ]);
      if (
        [
          'calcom',
          'tally',
          'gumroad',
          'acuity',
          'fillout',
          'eventbrite',
          'savvycal',
          'tidycal',
          'luma',
          'teachable',
        ].includes(source.value)
      )
        area.append(
          hint(
            'This kind of key can also make changes in ' +
              title(source.value) +
              '. We only read with it. Create one just for this, so you can remove it any time.',
          ),
        );
      if (p.keys.calls.includes(source.value))
        area.append(
          hint(
            title(source.value) +
              ' reports each new payment and cannot list earlier ones. It must be able to reach this workspace from the internet. Otherwise download your payments there and use Import past weeks.',
          ),
        );
      if (!['plausible', 'umami', 'stripe', 'slack'].includes(source.value))
        area.append(hint('We keep daily counts only. Names, answers and amounts are not stored.'));
    };
    source.onchange();
    add.end();
  }
  function imports() {
    if (model.kind === 'creator') {
      panel.append(
        hint('Add earlier weeks of ' + model.goal + ' here. Posts are imported under Content.'),
      );
      return;
    }
    views.packages(panel);
    panel.append(
      hint(
        'Use one row per day and measure. Compare corrections before saving. Keep contact details, private messages and transaction IDs out of the file.',
      ),
    );
    const template = () =>
      [
        'date,source,metric,count,tag',
        r.window.from + ',forms,enquiries,3,',
        r.window.from + ',forms,phone_taps,5,',
      ].join('\n');
    panel.append(
      hint(
        'Daily history starts on ' +
          p.earliestDaily +
          '. Use the reporting calendar for your source. For missing dates in a comparison, open Trends or Acquisition to fill only the gaps.',
      ),
    );
    if (r) button(panel, 'Daily CSV template', () => download('daily.csv', template(), 'text/csv'));
    const templates = box(panel, 'Channel, campaign and location templates');
    templates.append(
      hint(
        'In GA4 use daily sessions and whole key events with one session dimension. Use lowercase public campaign IDs. For local profiles choose a short location ID. Keep dates on the original reporting calendar. Blank counts stay missing.',
      ),
    );
    for (const [name, header] of [
      ['Channel', 'Date,Session default channel group,Sessions,Key events'],
      ['Campaign', 'Date,Session campaign,Sessions,Key events'],
      ['Location', 'Date,Location,Website clicks,Call clicks,Direction requests'],
    ]) {
      templates.append(el('code', header));
      button(templates, name + ' CSV template', () =>
        download(name.toLowerCase() + '.csv', header + '\r\n', 'text/csv'),
      );
    }
    const guide = box(panel, 'Accepted columns and measures');
    guide.append(
      hint(
        'date,source,metric,count,tag · YYYY-MM-DD or YYYYMMDD · For Stripe, tag is the currency code. Use lowercase campaign IDs. GA4 also accepts Date,Sessions,Key events.',
      ),
    );
    for (const [name, metrics] of Object.entries(p.feeds))
      guide.append(el('p', name + ' · ' + metrics.join(', '), 'hint'));
    const preview = el('div');
    let generation = 0;
    function clearReview() {
      generation++;
      preview.replaceChildren();
    }
    async function show(action, input, after) {
      clearReview();
      const current = generation;
      const result = await api(action, input);
      if (generation !== current || !preview.isConnected) return;
      if (after) after.after(preview);
      if (action === 'import' && result.previous) {
        if (!result.fingerprint || result.previous.length !== input.rows.length)
          throw Error('Preview changed. Please retry.');
        result.changes = input.rows.map((row, i) => {
          const previous = result.previous[i];
          return {
            row,
            previous,
            status: previous == null ? 'new' : previous === row.count ? 'same' : 'correct',
          };
        });
      }
      if (result.empty) {
        preview.append(hint('No readings for those dates.'));
        return;
      }
      const changed = result.changes.filter((c) => c.status !== 'same');
      preview.append(
        el(
          'h3',
          changed.length +
            ' changes · ' +
            result.changes.filter((c) => c.status === 'correct').length +
            ' corrections',
        ),
      );
      const list = el('div', '', 'preview-list');
      list.tabIndex = 0;
      for (const { row, previous } of changed)
        list.append(
          hint(
            [row.day, row.source, row.metric, row.tag, previous ?? '—', '→', row.count].join(' '),
          ),
        );
      preview.append(list);
      if (changed.length)
        button(
          preview,
          'Save reviewed totals',
          () =>
            save(
              action,
              { ...input, confirm: result.fingerprint },
              'Totals saved. Open Weekly review for recent results.',
            ),
          '',
        );
    }
    const csv = form(panel, 'Preview daily totals', async () => {
      const file = fileInput.files[0];
      if (file.size > 131072) throw Error('Choose a file up to 128 KiB.');
      clearReview();
      const before = generation;
      const rows = dailyCSV(await file.text());
      if (generation === before) await show('import', { rows }, csv.f);
    });
    const fileInput = field(csv.f, 'Daily or GA4 CSV', 'file', 'file');
    fileInput.accept = '.csv';
    csv.f.addEventListener('input', clearReview);
    csv.end();
    const localProfile = box(panel, 'Google Business Profile history');
    localProfile.append(
      hint(
        'Choose a saved daily metrics JSON response for one location. Check the location yourself. Only the location ID, daily counts and dates are sent for review. The file stays on this device. Choose a shorter range if there are more than 730 readings.',
      ),
    );
    const profile = form(localProfile, 'Preview profile totals', async (v) => {
      clearReview();
      const before = generation;
      const file = profileFile.files[0];
      if (file.size > 524288) throw Error('Use a profile response up to 512 KiB.');
      const { rows, excluded } = profileRows(await file.text(), v.place, v.start, v.end);
      if (generation !== before) return;
      await show('import', { rows }, localProfile);
      if (generation === before + 1)
        preview.prepend(
          hint(
            rows.length +
              ' readings for ' +
              v.place +
              ' · ' +
              excluded +
              ' outside the selected dates.',
          ),
        );
    });
    const profileFile = field(profile.f, 'Business Profile JSON', 'profile', 'file');
    profileFile.removeAttribute('name');
    profileFile.accept = '.json';
    field(profile.f, 'Location ID', 'place').placeholder = 'studio';
    field(profile.f, 'Profile from', 'start', 'date', '', true).min = p.earliestDaily;
    field(profile.f, 'Profile through', 'end', 'date', '', true);
    profile.f.addEventListener('input', clearReview);
    profile.end();
    button(panel, 'Compare saved acquisition data', () => open('acquisition'));
    if (model.host) {
      const net = box(panel, 'Count verified Netlify enquiries');
      net.append(
        hint(
          'Choose a verified CSV export from one contact form. Your browser counts submissions locally. Only dates, the time zone and daily totals go to Riscontro. Enquiries do not confirm bookings.',
        ),
      );
      const local = el('div');
      const n = form(net, 'Count enquiries on this device', async (v) => {
        local.replaceChildren();
        clearReview();
        const file = picker.files[0];
        if (!file || file.size > 4194304) throw Error('Use a CSV up to 4 MiB.');
        const bytes = await file.arrayBuffer();
        let csv;
        try {
          csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
          throw Error('Use a UTF-8 CSV export.');
        }
        const { rows, total, duplicates, outside, hasIds } = netlifyTotals(csv, {
          ...v,
          earliest: p.earliestDaily,
        });
        if (!n.f.isConnected || picker.files[0] !== file) return;
        local.append(
          el('strong', total + ' enquiries · ' + rows.length + ' reported days'),
          hint(
            outside +
              ' outside the period · ' +
              (hasIds
                ? duplicates + ' duplicate IDs skipped'
                : 'No submission IDs. Each row counts once.'),
          ),
          hint(
            'Use the same form and time zone every time. Totals for matching dates replace earlier counts after review.',
          ),
        );
        button(local, 'Download counts only', () =>
          download(
            'netlify-daily.csv',
            [
              'date,source,metric,count,tag',
              ...rows.map((row) => [row.day, row.source, row.metric, row.count, row.tag].join(',')),
            ].join('\n'),
            'text/csv',
          ),
        );
        button(
          local,
          'Preview enquiry totals',
          async () => {
            await show('import', { rows }, net);
            preview.scrollIntoView({ block: 'nearest' });
          },
          '',
        );
      });
      const picker = field(n.f, 'Verified Netlify CSV', 'private', 'file');
      picker.removeAttribute('name');
      picker.accept = '.csv';
      const dates = el('div', '', 'split');
      n.f.append(dates);
      field(dates, 'Count from', 'from', 'date', r?.window.from);
      field(dates, 'Count through', 'to', 'date', r?.window.to);
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const zones = [
        ...new Set([zone, 'UTC', 'Europe/Zurich', ...(Intl.supportedValuesOf?.('timeZone') ?? [])]),
      ];
      field(n.f, 'Reporting time zone', 'zone', zones, zone);
      field(
        n.f,
        'I have every submission for this period. Include zero for days without enquiries.',
        'complete',
        'checkbox',
        false,
      );
      n.f.addEventListener('input', () => {
        local.replaceChildren();
        clearReview();
      });
      n.end();
      net.append(local);
    }
    if (p.reports.some((e) => e.source === 'ga4' && e.available)) {
      const ga = form(panel, 'Preview GA4 dates', (v) => show('ga-history', v));
      field(ga.f, 'First day', 'from', 'date').min = p.earliestDaily;
      field(ga.f, 'Last day (up to 28 days per batch)', 'to', 'date');
      ga.end();
    }
    panel.append(preview);
    const history = p.reports.filter(
      (entry) => entry.available && ['umami', 'matomo', 'plausible', 'bing'].includes(entry.source),
    );
    if (history.length) {
      const item = box(panel, 'Check analytics and import history');
      const check = form(item, 'Preview source data', (v) => show('history', v));
      field(
        check.f,
        'Analytics provider',
        'source',
        history.map((e) => [e.source, title(e.source)]),
      );
      field(check.f, 'From', 'from', 'date').min = p.earliestDaily;
      field(check.f, 'Through', 'to', 'date');
      check.f.append(hint('Use completed dates. Up to 28 days per batch, or two days for Matomo.'));
      check.end();
      item.after(preview);
    }
    if (model.host) {
      const audit = box(panel, 'Import a website health report');
      audit.append(
        hint(
          'Use the JSON output from the Riscontro site audit. Only matching website paths, finding codes and severity are sent.',
        ),
      );
      const a = form(audit, 'Save reviewed audit', async () => {
        const file = selectedFile.files[0];
        if (file.size > 262144) throw Error('Audit file too large.');
        const report = JSON.parse(await file.text()).sites?.find(
          (x) => x.origin === 'https://' + model.host,
        );
        if (!report) throw Error('No matching website in this audit.');
        const findings = report.findings.map(({ code, url, severity }) => {
          const u = new URL(url);
          return { code, url: u.origin + u.pathname, severity };
        });
        await save(
          'audit',
          { origin: report.origin, checkedAt: report.checkedAt, findings },
          'Website health updated.',
        );
      });
      const selectedFile = field(a.f, 'Site audit JSON', 'audit', 'file');
      a.end();
    }
  }

  function campaigns() {
    button(panel, 'Compare campaign results', () => open('acquisition'));
    panel.append(
      hint(
        'Tag a link for ' +
          model.host +
          '. Use a unique campaign ID and lowercase slugs. Keep private details out of URLs. Each ID identifies one link.',
      ),
    );
    const c = form(panel, 'Build link', (v) => save('campaign', v, 'Link saved.'));
    const fields = el('div', '', 'split');
    c.f.append(fields);
    for (const [name, label, sample] of [
      ['path', 'Public page path', '/'],
      ['tag', 'Campaign ID', 'spring-launch'],
      ['source', 'Source', 'linkedin'],
      ['medium', 'Medium', 'social'],
    ]) {
      const f = field(fields, label, name);
      f.placeholder = sample;
      if (name === 'path') f.value = '/';
    }
    c.end();
    for (const entry of p.campaigns) {
      const row = el('div', '', 'collection-row');
      row.append(el('strong', entry.tag), el('p', entry.url));
      button(row, 'Copy link', async () => {
        await navigator.clipboard.writeText(entry.url);
        row.append(hint('Link copied.'));
      });
      series(
        row,
        p.signals.filter((s) => s.source === 'campaign' && s.tag === entry.tag),
      );
      panel.append(row);
    }
    panel.append(
      hint(
        'GA4 can check one campaign each day in rotation. You can also import tagged sessions from an analytics report. Pageviews alone cannot tell you who followed a link.',
      ),
    );
  }
  function spaces() {
    panel.append(hint('Using ' + p.spaces.length + ' of ' + p.max + ' workspaces.'));
    for (const entry of p.spaces) {
      const row = el('div', '', 'metric-row');
      row.append(el('strong', entry.label), el('small', entry.kind));
      if (entry.id === p.id) row.append(el('span', 'Current workspace'));
      else {
        button(row, 'Open ' + entry.label, async () => {
          await api('switch', entry.id);
          location.replace('/account');
        });
        if (entry.kind !== model.kind)
          button(row, 'Compare with ' + entry.label, () =>
            save('pair', entry.id, 'Added to your weekly review.'),
          );
      }
      panel.append(row);
    }
    if (p.pair) button(panel, 'Remove comparison', () => save('pair', '', 'Comparison removed.'));
    if (p.spaces.length < p.max) {
      const add = box(panel, 'Add a workspace');
      const formAdd = form(add, 'Add workspace', async (v) => {
        const value =
          v.kind === 'website'
            ? { kind: v.kind, host: v.host.trim().toLowerCase(), goal: v.goal, automatic: false }
            : v.kind === 'creator'
              ? {
                  kind: v.kind,
                  name: v.brand.trim(),
                  goal: v.result,
                  accounts: v.handle.trim()
                    ? [{ platform: v.platform, handle: v.handle.trim() }]
                    : [],
                }
              : { kind: v.kind, name: v.name, github: v.github, npm: v.npm, pypi: v.pypi };
        await api('create', value);
        location.replace('/account');
      });
      const kind = field(formAdd.f, 'Workspace type', 'kind', [
        ['website', 'Business website'],
        ['creator', 'Expert or creator'],
        ['project', 'Open-source project'],
      ]);
      const business = el('div'),
        creator = el('div'),
        project = el('div');
      formAdd.f.append(business, creator, project);
      field(creator, 'Your name or brand', 'brand', 'text', '', true).maxLength = 80;
      field(creator, 'What should your content lead to?', 'result', [
        'enquiries',
        'bookings',
        'signups',
        'orders',
        'calls',
      ]);
      accountFields(creator, model.platforms, { el, hint, field }, true, model.youtubeHandles);
      field(business, 'New hostname', 'host', 'text', '', true);
      field(business, 'Business result', 'goal', [
        'bookings',
        'enquiries',
        'calls',
        'orders',
        'signups',
      ]);
      business.append(
        hint('Begin with weekly check-ins. Operator credentials are not copied from another site.'),
      );
      for (const [key, name] of [
        ['name', 'Project title'],
        ['github', 'Public GitHub owner/repository'],
        ['npm', 'Public npm package'],
        ['pypi', 'Public PyPI package'],
      ])
        field(project, name, key, 'text', '', true);
      project.append(hint('Add at least one public identifier. Saving starts public collection.'));
      kind.onchange = () => {
        business.hidden = kind.value !== 'website';
        creator.hidden = kind.value !== 'creator';
        project.hidden = kind.value !== 'project';
      };
      kind.onchange();
      formAdd.end();
    }
    const guest = box(panel, 'Share a read-only weekly summary');
    guest.append(
      hint(
        'Choose an existing account. They can see the workspace name, week and first three summary lines. No invitation email is sent. Revoke here at any time.',
      ),
    );
    const g = form(guest, 'Grant summary access', (v) =>
      save(
        'share',
        v.email.toLowerCase(),
        'Check the viewers below. Only registered accounts can be added.',
      ),
    );
    field(g.f, 'Viewer email', 'email', 'email');
    g.end();
    for (const email of p.viewers)
      button(guest, 'Revoke ' + email, () => save('unshare', email, 'Summary access removed.'));
    shared(panel);
  }
  function settings() {
    const o = form(panel, 'Save report options', (v) =>
      save(
        'options',
        {
          language: v.language,
          reviewWeeks: Number(v.weeks),
          notify: !!v.notify,
          threshold: Number(v.days),
          quiet: Number(v.hour),
          closed: v.closed
            .split(',')
            .map((d) => d.trim())
            .filter(Boolean),
        },
        'Report options saved.',
      ),
    );
    const fields = el('div', '', 'split');
    o.f.append(fields);
    field(
      fields,
      'Weekly summary language',
      'language',
      [
        ['en', 'English'],
        ['it', 'Italiano'],
        ['de', 'Deutsch'],
        ['fr', 'Français'],
        ['es', 'Español'],
        ['pt', 'Português (Brasil)'],
      ],
      set.language,
    );
    // Rarely needed by somebody who works alone. Kept, so saving changes nothing unseen.
    const extra = model.kind === 'creator' ? el('div', '', 'split') : fields;
    if (extra !== fields) {
      const more = box(o.f, 'More options');
      more.append(extra);
    }
    field(extra, 'Weeks per comparison period', 'weeks', ['4', '8'], set.reviewWeeks);
    field(
      extra,
      'Weeks to leave out, as their Mondays (YYYY-MM-DD, separated by commas)',
      'closed',
      'text',
      set.closed.join(', '),
      true,
    );
    const threshold = field(extra, 'Response wait in days', 'days', 'number', set.threshold);
    threshold.min = 1;
    threshold.max = 90;
    if (model.kind === 'creator') threshold.parentNode.hidden = true;
    field(
      extra,
      'Daily check hour (UTC)',
      'hour',
      Array.from({ length: 24 }, (_, i) => String(i)),
      String(set.quiet),
    );
    field(
      o.f,
      (model.kind === 'creator'
        ? 'Tell me when a connected service stops working, via '
        : 'Send changes in source health and waiting threads via ') +
        (p.slack ? 'the configured Slack channel' : 'email'),
      'notify',
      'checkbox',
      set.notify,
    );
    o.end();
    const account = box(panel, 'Plan and account data');
    account.append(
      hint(
        (p.paid ? 'Paid' : 'Standard') +
          ' · ' +
          p.max +
          ' workspaces' +
          (model.kind === 'creator'
            ? '.'
            : ' · ' + (p.paid ? 480 : 96) + ' signed total deliveries per day.'),
      ),
    );
    if (model.kind !== 'creator') {
      account.append(hint('Workspace ID · ' + p.id));
      for (const u of p.usage) account.append(hint(title(u.kind) + ' today · ' + u.count));
    }
    if (p.billing)
      button(account, p.paid ? 'Manage subscription' : 'View payment options', async () =>
        location.assign((await api('billing')).url),
      );
    button(account, 'Export this workspace', async () =>
      download('riscontro-workspace.json', JSON.stringify(await api('export'), null, 2)),
    );
    if (!set.stop)
      button(
        account,
        'Stop all connections and sharing',
        async () => {
          if (
            confirm(
              'Pause checks, remove viewers, forget the personal Google grant and stop incoming totals? To revoke at Google, use Revoke Google access first.',
            )
          )
            await save('stop', {}, 'Connections stopped. Saved data is unchanged.');
        },
        'danger',
      );
    const change = box(panel, 'Change email or request account deletion');
    change.append(
      hint(
        'This applies to all of your workspaces. Deletion blocks access immediately after confirmation. The operator must complete storage removal and expire backups. Export each workspace first.',
      ),
    );
    const identity = form(change, 'Send confirmation codes', async (v) => {
      const value = {
        action: v.choice,
        ...(v.choice === 'address' ? { email: v.newEmail.toLowerCase() } : {}),
      };
      await api('identity', value);
      identity.f.hidden = true;
      const verify = form(change, 'Confirm account change', async (codes) => {
        await api('identity', { ...value, ...codes });
        location.replace('/login');
      });
      field(verify.f, 'Code sent to current email', 'code');
      if (v.choice === 'address') field(verify.f, 'Code sent to new email', 'proof');
      verify.end();
    });
    const choice = field(identity.f, 'Account action', 'choice', [
      ['address', 'Change sign-in email'],
      ['delete', 'Request deletion of all my workspaces'],
    ]);
    const next = field(identity.f, 'New sign-in email', 'newEmail', 'email');
    choice.onchange = () => {
      next.required = choice.value === 'address';
      next.parentNode.hidden = !next.required;
    };
    identity.end();
  }
}
