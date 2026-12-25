import { periods } from './insights.js';

const channels = new Set([
  'direct',
  'organic-search',
  'organic-social',
  'organic-shopping',
  'organic-video',
  'paid-search',
  'paid-social',
  'paid-shopping',
  'paid-video',
  'paid-other',
  'email',
  'affiliates',
  'referral',
  'video',
  'display',
  'audio',
  'sms',
  'mobile-push-notifications',
  'cross-network',
  'unassigned',
  'ai-assistants',
]);
const profileMetrics = {
  WEBSITE_CLICKS: 'website_clicks',
  CALL_CLICKS: 'call_clicks',
  BUSINESS_DIRECTION_REQUESTS: 'direction_requests',
};
function locationId(value) {
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(value))
    throw Error('Use a short lowercase location ID without personal details.');
  return value;
}
function whole(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.0+)?$/.test(value) || Number(value) > 1e12)
    throw Error('Use whole counts with no separators.');
  return Number(value);
}
function dateKey(raw) {
  const d = raw.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
  if (
    !/^\d{4}-\d\d-\d\d$/.test(d) ||
    !Number.isFinite(Date.parse(d)) ||
    new Date(d).toISOString().slice(0, 10) !== d
  )
    throw Error('Use a calendar date for every reading.');
  return d;
}
function bounded(rows) {
  if (!rows.length || rows.length > 730 || JSON.stringify(rows).length > 120000)
    throw Error('Use 1–730 readings and split larger files by date.');
  const seen = new Set();
  for (const row of rows) {
    const key = JSON.stringify([row.day, row.source, row.metric, row.tag]);
    if (seen.has(key))
      throw Error('Two rows describe the same daily count. Check for overlapping dates.');
    seen.add(key);
  }
  return rows;
}

// Only the three daily totals and the owner's public location label leave the browser.
export function profileRows(raw, tag, from = '', to = '') {
  locationId(tag);
  let groups;
  try {
    groups = JSON.parse(raw)?.multiDailyMetricTimeSeries;
  } catch {
    /* common error below */
  }
  const invalid = () =>
    Error('Choose a Google Business Profile daily response without breakdowns.');
  if (!Array.isArray(groups) || !groups.length) throw invalid();
  const result = [];
  let excluded = 0;
  for (const group of groups) {
    if (!Array.isArray(group?.dailyMetricTimeSeries)) throw invalid();
    for (const entry of group.dailyMetricTimeSeries) {
      if (typeof entry?.dailyMetric !== 'string') throw invalid();
      if (!Object.hasOwn(profileMetrics, entry.dailyMetric)) continue;
      if (entry.dailySubEntityType !== undefined || !Array.isArray(entry.timeSeries?.datedValues))
        throw invalid();
      for (const point of entry.timeSeries.datedValues) {
        const { year, month, day: date } = point?.date ?? {};
        if (![year, month, date].every(Number.isInteger)) throw invalid();
        const day = dateKey(
          [year, String(month).padStart(2, '0'), String(date).padStart(2, '0')].join('-'),
        );
        // In a DatedValue only, an absent value means zero. Never synthesize absent dates.
        const count = Object.hasOwn(point, 'value') ? whole(point.value) : 0;
        if ((from && day < from) || (to && day > to)) {
          excluded++;
          continue;
        }
        result.push({
          day,
          source: 'profile',
          metric: profileMetrics[entry.dailyMetric],
          tag,
          count,
        });
      }
    }
  }
  if (!result.length) throw Error('No supported daily profile readings in this range.');
  return { rows: bounded(result), excluded };
}

export function dailyCSV(raw) {
  const [first, ...rest] = raw
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith('#'));
  if (!first) throw Error('Choose a CSV with a header and daily readings.');
  const split = first.includes(';') ? ';' : ',';
  const fields = (s) =>
    s.split(split).map((v) => {
      const field = v.trim().replace(/^"([^"]*)"$/, '$1');
      if (field.includes('"'))
        throw Error('Use plain columns without embedded quotes or separators.');
      return field;
    });
  const headers = fields(first);
  const heading = headers
    .map((s) => s.toLowerCase().replaceAll(' ', '').replaceAll('_', ''))
    .join(',');
  const simple = ['date,source,metric,count,tag', 'date,source,metric,count'].includes(heading);
  const ga = heading === 'date,sessions,keyevents';
  const campaign = heading === 'date,sessioncampaign,sessions,keyevents';
  const channel = heading === 'date,sessiondefaultchannelgroup,sessions,keyevents';
  const profile = heading === 'date,location,websiteclicks,callclicks,directionrequests';
  if (!simple && !ga && !campaign && !channel && !profile)
    throw Error('Use a daily, GA4 or location template. Remove extra columns.');
  return bounded(
    rest.flatMap((line) => {
      const values = fields(line);
      if (values.length !== headers.length) throw Error('Check every column in the file.');
      const [date, source, metric, n, tag] = values;
      const day = dateKey(date);
      if (simple) return [{ day, source, metric, count: whole(n), ...(tag ? { tag } : {}) }];
      if (profile) {
        const location = locationId(source);
        return Object.values(profileMetrics).flatMap((metric, i) =>
          values[i + 2] === ''
            ? []
            : [{ day, source: 'profile', metric, count: whole(values[i + 2]), tag: location }],
        );
      }
      const label = channel ? source.toLowerCase().replaceAll(' ', '-') : source;
      if (channel && !channels.has(label))
        throw Error('Use a known default channel group. Split out custom groups and totals.');
      if (campaign && !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(label))
        throw Error('Use lowercase public campaign IDs. Remove unnamed campaigns and totals.');
      return ['sessions', campaign ? 'goals' : 'key_events'].flatMap((metric, i) => {
        const value = values[i + (ga ? 1 : 2)];
        return value === '' && !ga
          ? []
          : [
              {
                day,
                source: campaign ? 'campaign' : channel ? 'channel' : 'ga4',
                metric,
                count: whole(value),
                ...(ga ? {} : { tag: label }),
              },
            ];
      });
    }),
  );
}

const sections = {
  campaign: { label: 'Campaigns', measures: ['sessions', 'goals'] },
  channel: { label: 'GA4 channels', measures: ['sessions', 'key_events'] },
  profile: { label: 'Local profiles', measures: Object.values(profileMetrics) },
};
const prompts = {
  en: {
    title: 'Worth checking this week',
    compare: 'Compare results',
    campaign: 'Campaign',
    channel: 'Channel',
    profile: 'Business profile',
    sessions: 'Sessions',
    goals: 'Goal events',
    key_events: 'Key events',
    call_clicks: 'Call button clicks',
    website_clicks: 'Website clicks',
    direction_requests: 'Direction requests',
    phone: 'Check the listed phone number and opening hours. A tap does not confirm a call.',
    route: 'Check the map pin and the directions to the entrance.',
    link: 'Try the website link from the listing on a phone.',
    traffic:
      'Check the landing page and the links you shared. Look for changes in how traffic was measured.',
    event: 'Try the main action on a phone and check that the event appears in analytics.',
    rise: 'Look for a recent change in Trends. Check the next complete week before drawing conclusions.',
  },
  it: {
    title: 'Da verificare questa settimana',
    compare: 'Confronta i risultati',
    campaign: 'Campagna',
    channel: 'Canale',
    profile: 'Profilo dell’attività',
    sessions: 'Sessioni',
    goals: 'Eventi obiettivo',
    key_events: 'Eventi chiave',
    call_clicks: 'Tocchi sul pulsante di chiamata',
    website_clicks: 'Clic sul sito',
    direction_requests: 'Richieste di indicazioni',
    phone:
      'Verifica il numero di telefono e gli orari sulla scheda. Un tocco non conferma una chiamata.',
    route: 'Controlla la posizione sulla mappa e le indicazioni per trovare l’ingresso.',
    link: 'Prova il link al sito dalla scheda sul cellulare.',
    traffic:
      'Controlla la pagina di destinazione e i link condivisi. Verifica se è cambiato il modo di misurare il traffico.',
    event:
      'Prova l’azione principale sul cellulare e verifica che venga registrata nelle statistiche.',
    rise: 'Cerca una modifica recente in Tendenze. Prima di trarre conclusioni, verifica la prossima settimana completa.',
  },
  de: {
    title: 'Diese Woche prüfen',
    compare: 'Ergebnisse vergleichen',
    campaign: 'Kampagne',
    channel: 'Kanal',
    profile: 'Unternehmensprofil',
    sessions: 'Sitzungen',
    goals: 'Zielereignisse',
    key_events: 'Schlüsselereignisse',
    call_clicks: 'Klicks auf Anrufen',
    website_clicks: 'Website-Klicks',
    direction_requests: 'Wegbeschreibungen',
    phone:
      'Prüfe die Telefonnummer und die Öffnungszeiten im Profil. Ein Klick bestätigt keinen Anruf.',
    route: 'Prüfe den Standort auf der Karte und die Wegbeschreibung zum Eingang.',
    link: 'Teste den Website-Link im Profil auf dem Handy.',
    traffic:
      'Prüfe die Zielseite und die geteilten Links. Hat sich die Messung der Besuche geändert?',
    event: 'Probiere die Hauptaktion auf dem Handy aus und prüfe, ob das Ereignis erfasst wird.',
    rise: 'Suche in den Trends nach einer aktuellen Änderung. Prüfe die nächste vollständige Woche, bevor du Schlüsse ziehst.',
  },
  fr: {
    title: 'À vérifier cette semaine',
    compare: 'Comparer les résultats',
    campaign: 'Campagne',
    channel: 'Canal',
    profile: 'Fiche d’établissement',
    sessions: 'Sessions',
    goals: 'Événements liés aux objectifs',
    key_events: 'Événements clés',
    call_clicks: 'Clics sur le bouton d’appel',
    website_clicks: 'Clics vers le site',
    direction_requests: 'Demandes d’itinéraire',
    phone:
      'Vérifiez le numéro de téléphone et les horaires sur la fiche. Un clic ne confirme pas un appel.',
    route: 'Vérifiez le repère sur la carte et les indications pour trouver l’entrée.',
    link: 'Sur un téléphone, testez le lien vers le site depuis la fiche.',
    traffic:
      'Vérifiez la page de destination et les liens partagés. La mesure du trafic a-t-elle changé ?',
    event:
      'Testez l’action principale sur un téléphone et vérifiez que l’événement est enregistré.',
    rise: 'Cherchez un changement récent dans Tendances. Vérifiez la prochaine semaine complète avant de tirer des conclusions.',
  },
  es: {
    title: 'Para revisar esta semana',
    compare: 'Comparar resultados',
    campaign: 'Campaña',
    channel: 'Canal',
    profile: 'Ficha del negocio',
    sessions: 'Sesiones',
    goals: 'Eventos de objetivo',
    key_events: 'Eventos clave',
    call_clicks: 'Clics en el botón de llamada',
    website_clicks: 'Clics al sitio web',
    direction_requests: 'Solicitudes de indicaciones',
    phone:
      'Revisa el número de teléfono y el horario de la ficha. Un clic no confirma una llamada.',
    route: 'Revisa el punto en el mapa y las indicaciones para llegar a la entrada.',
    link: 'Prueba desde un móvil el enlace de la ficha a tu sitio.',
    traffic:
      'Revisa la página de destino y los enlaces que compartiste. Comprueba si cambió la forma de medir el tráfico.',
    event:
      'Prueba la acción principal en un móvil y comprueba que el evento aparece en las estadísticas.',
    rise: 'Busca un cambio reciente en Tendencias. Revisa la próxima semana completa antes de sacar conclusiones.',
  },
  pt: {
    title: 'Para conferir esta semana',
    compare: 'Comparar resultados',
    campaign: 'Campanha',
    channel: 'Canal',
    profile: 'Perfil da empresa',
    sessions: 'Sessões',
    goals: 'Eventos de meta',
    key_events: 'Eventos principais',
    call_clicks: 'Cliques no botão de ligação',
    website_clicks: 'Cliques no site',
    direction_requests: 'Pedidos de rota',
    phone:
      'Confira o telefone e o horário de funcionamento no perfil. Um clique não confirma uma ligação.',
    route: 'Confira o ponto no mapa e a rota até a entrada.',
    link: 'Teste em um celular o link do perfil para o site.',
    traffic:
      'Confira a página de destino e os links que você compartilhou. Veja se a forma de medir o tráfego mudou.',
    event: 'Teste a ação principal em um celular e confira se o evento aparece nas estatísticas.',
    rise: 'Procure uma mudança recente em Tendências. Confira a próxima semana completa antes de tirar conclusões.',
  },
};
const names = prompts.en;
const format = (n) => (n == null ? '—' : n.toLocaleString());
const delta = (n) => (n > 0 ? '+' + format(n) : format(n));
function reading(values, total) {
  const closed = values.some((v) => v.week.closed);
  const days = values.reduce((sum, v) => sum + (v.p?.days ?? 0), 0);
  return { total, days, closed };
}
export function breakdown(data, links, source, end, span, order) {
  const groups = new Map();
  function group(tag) {
    if (!groups.has(tag)) groups.set(tag, { tag, measures: {} });
    return groups.get(tag);
  }
  if (source === 'campaign')
    for (const link of links) {
      const u = new URL(link.url);
      group(link.tag).placement = [
        u.searchParams.get('utm_source'),
        u.searchParams.get('utm_medium'),
        u.pathname,
      ].join(' · ');
    }
  for (const row of data.rows) {
    if (row.source !== source) continue;
    const { prior, recent } = periods(data, row.key, end, span);
    const previous = reading(prior.values, prior.total);
    const current = reading(recent.values, recent.total);
    group(row.tag).measures[row.metric] = {
      key: row.key,
      history: { row, prior, recent },
      previous,
      current,
      change:
        previous.total == null || current.total == null ? null : current.total - previous.total,
    };
  }
  const cards = [...groups.values()];
  for (const card of cards) {
    const m = card.measures;
    const events = m.goals ?? m.key_events;
    const sessions = m.sessions?.current.total;
    if (sessions > 0 && events?.current.total != null)
      card.per100 = (events.current.total * 100) / sessions;
    const metric = m[order];
    const value = metric?.current.total;
    card.value = value ?? null;
    if (metric?.current.closed || metric?.previous.closed)
      card.tip = 'Planned closure. Choose dates without a closed week for a comparison.';
    else if (value == null)
      card.tip = 'Check the missing dates. Enter zero only for days with a confirmed zero.';
    else if (source === 'profile') {
      card.tip = {
        website_clicks:
          'Open the website link from the listing on a phone. Make the next step easy to find.',
        call_clicks: 'Check the listed phone number and the hours when someone can answer.',
        direction_requests: 'Check the map pin, the entrance and directions from public transport.',
      }[order];
    } else if (sessions == null || events?.current.total == null)
      card.tip = 'Add sessions and events for the same dates to compare them.';
    else if (sessions === 0)
      card.tip = 'Check the link and tracking setup before judging this placement.';
    else if (sessions < 20)
      card.tip = 'Few sessions. Try a longer period before making a decision.';
    else if (events.current.total === 0)
      card.tip = 'Test the landing page and verify that the intended event is recorded.';
    else if (m.sessions.change > 0 && events.change != null && events.change <= 0)
      card.tip =
        'Sessions rose without more events. Check whether the page delivers what the link promised.';
    else if (events.change > 0)
      card.tip =
        'More events. Repeat one placement with a fresh campaign ID and check the next full period.';
    else
      card.tip =
        'Change one link or call to action. Mark the date in Trends and review the next complete period.';
  }
  return cards.sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.tag.localeCompare(b.tag));
}

export function acquisitionCsv(cards, source, from, split, through) {
  const lines = [
    'source,tag,metric,previous_start,current_start,current_end,previous_total,previous_days,previous_closed,current_total,current_days,current_closed,change',
  ];
  for (const c of cards)
    for (const metric of sections[source].measures) {
      const item = c.measures[metric];
      if (!item) continue;
      const { previous: a, current: b, change } = item;
      lines.push(
        [
          source,
          c.tag,
          metric,
          from,
          split,
          through,
          a.total,
          a.days,
          a.closed,
          b.total,
          b.days,
          b.closed,
          change,
        ].join(','),
      );
    }
  return lines.join('\r\n') + '\r\n';
}
const lastDay = (d) => new Date(Date.parse(d) + 6 * 86400000).toISOString().slice(0, 10);

// Reuse the two weeks already present in the workspace. Do not fetch a year
// of history or make an additional provider call to suggest a next step.
export function weeklyOpportunity(signals, settings, review) {
  if (
    !review?.baseline ||
    settings.closed.some((day) => day === review.window.from || day === review.baseline.from)
  )
    return;
  const rows = signals.filter(
    (r) =>
      Object.hasOwn(sections, r.source) &&
      sections[r.source].measures.includes(r.metric) &&
      r.priorDays === 7 &&
      r.recentDays === 7 &&
      r.prior >= 10 &&
      Math.abs(r.recent - r.prior) * 10 >= r.prior * 3,
  );
  const ratio = (r) => r.recent / r.prior;
  const pick = rows.sort(
    (a, b) =>
      Number(ratio(a) >= 1) - Number(ratio(b) >= 1) ||
      Math.abs(ratio(b) - 1) - Math.abs(ratio(a) - 1),
  )[0];
  if (!pick) return;
  const t = prompts[settings.language] ?? prompts.en;
  const task =
    pick.recent > pick.prior
      ? 'rise'
      : ({
          call_clicks: 'phone',
          website_clicks: 'link',
          direction_requests: 'route',
          sessions: 'traffic',
        }[pick.metric] ?? 'event');
  return {
    pick,
    title: t.title,
    compare: t.compare,
    tip: t[task],
    label: [t[pick.source], pick.tag, t[pick.metric]].join(' · '),
  };
}

export function acquisition(
  root,
  data,
  { el, hint, field, button, download, model, open, api, repair },
  focus,
) {
  const links = model.portal.campaigns;
  const counts = Object.entries(sections).map(([key, v]) => {
    const tags = new Set(data.rows.filter((r) => r.source === key).map((r) => r.tag));
    if (key === 'campaign') for (const c of links) tags.add(c.tag);
    return [key, v.label + ' (' + tags.size + ')'];
  });
  const initial =
    focus?.source ??
    ['campaign', 'channel', 'profile'].find((key) => data.rows.some((r) => r.source === key)) ??
    'campaign';
  const controls = el('div', '', 'trend-controls');
  const section = field(controls, 'Compare', 'section', counts, initial);
  const order = field(controls, 'Rank by', 'rank', []);
  const span = field(controls, 'Weeks per period', 'span', ['1', '4', '8', '13', '26']);
  const end = field(controls, 'Week ending', 'end', []);
  const results = el('div', '', 'acquisition-report');
  root.append(
    hint(
      'Where are people finding you? Compare complete weeks within one source. The earlier period appears first.',
    ),
    controls,
    results,
  );
  const actions = el('div', '', 'trend-buttons');
  button(actions, 'Import acquisition history', () => open('imports'));
  if (model.host) button(actions, 'Build a tagged link', () => open('campaigns'));
  button(actions, 'Review milestones', () => open('trends'));
  root.append(actions);
  function dates() {
    const prior = Number(end.value || data.weeks.length - 1);
    end.replaceChildren();
    for (let i = data.weeks.length - 1; i >= Number(span.value) * 2 - 1; i--)
      end.append(new Option(lastDay(data.weeks[i].from), String(i)));
    if (prior >= Number(span.value) * 2 - 1) end.value = String(prior);
  }
  function measures() {
    order.replaceChildren();
    const metrics = sections[section.value].measures;
    for (const metric of metrics) order.append(new Option(names[metric], metric));
    order.value =
      metrics.find((m) => data.rows.some((r) => r.source === section.value && r.metric === m)) ??
      metrics[0];
  }
  function paint() {
    results.replaceChildren();
    const source = section.value;
    const n = Number(span.value),
      index = Number(end.value),
      days = 7 * n;
    const from = data.weeks[index - 2 * n + 1].from,
      split = data.weeks[index - n + 1].from,
      through = lastDay(data.weeks[index].from);
    const cards = breakdown(data, links, source, index, n, order.value);
    const local = source === 'profile';
    results.append(
      hint(from + ' – ' + lastDay(data.weeks[index - n].from) + '  →  ' + split + ' – ' + through),
    );
    if (!cards.length) {
      results.append(
        el('h3', 'Start with a report'),
        hint(
          {
            campaign:
              'Build a campaign link or import dated sessions and key events by session campaign.',
            profile:
              'Choose a stable ID for each location. Bring a Google Business Profile daily response or a location CSV.',
            channel:
              'Import GA4 sessions and key events by date and session default channel group.',
          }[source],
        ),
      );
      return;
    }
    const complete = cards.filter((c) => c.value != null);
    const summary = el('div', '', 'acquisition-summary');
    summary.append(
      el(
        'strong',
        complete.length +
          ' of ' +
          cards.length +
          ' complete for ' +
          names[order.value].toLowerCase(),
      ),
      el(
        'p',
        local
          ? 'A call click is a tap on a button. It does not confirm a conversation or an appointment.'
          : 'Events per 100 sessions can exceed 100. One person can trigger several events. Channels and campaigns may overlap. Never add the two reports.',
      ),
    );
    results.append(summary);
    const grid = el('div', '', 'owner-board');
    for (const c of cards) {
      const card = el('article', '', 'portfolio-card acquisition-card');
      if (
        focus?.source === source &&
        focus.tag === c.tag &&
        order.value === focus.metric &&
        n === 1 &&
        index === data.weeks.length - 1
      ) {
        card.classList.add('highlight-placement');
        card.tabIndex = -1;
      }
      const heading = el('div', '', 'growthHeading');
      heading.append(
        el('span', sections[source].label, 'tag'),
        el(
          'span',
          c.value == null ? 'Check dates' : 'Complete',
          c.value == null ? 'state incomplete' : 'state',
        ),
      );
      card.append(heading, el('h3', source === 'channel' ? c.tag.replaceAll('-', ' ') : c.tag));
      if (source === 'campaign')
        card.append(hint(c.placement ?? 'Imported ID without a saved link'));
      for (const metric of [
        order.value,
        ...sections[source].measures.filter((k) => k !== order.value),
      ]) {
        const m = c.measures[metric];
        if (!m && metric !== order.value) continue;
        const line = el('div', '', 'acquisition-measure');
        line.append(el('span', names[metric]));
        const render = (v) =>
          v?.closed
            ? 'Closed'
            : v?.total == null
              ? (v?.days ?? 0) + '/' + days + ' days reported'
              : format(v.total);
        if (m?.change != null) {
          line.append(
            el('strong', render(m.previous) + ' → ' + render(m.current)),
            el('small', delta(m.change)),
          );
        } else {
          line.append(
            el('span', 'Previous · ' + render(m?.previous)),
            el('span', 'Selected · ' + render(m?.current)),
          );
        }
        card.append(line);
        if (m) repair(card, m.history, names[metric] + ' · ' + c.tag);
      }
      if (c.per100 != null)
        card.append(
          hint(
            c.per100.toLocaleString(undefined, { maximumFractionDigits: 2 }) +
              ' events per 100 sessions',
          ),
        );
      card.append(el('p', c.tip, 'acquisition-tip'));
      const key = c.measures[order.value]?.key;
      if (key) {
        const pinned = data.pin === key;
        const pin = button(
          card,
          (pinned ? 'Unpin ' : 'Pin ') + names[order.value].toLowerCase() + ' · ' + c.tag,
          async () => {
            const next = pinned ? '' : key;
            await api('focus', next);
            data.pin = next;
            paint();
            [...results.querySelectorAll('[data-measure]')]
              .find((b) => b.dataset.measure === key)
              ?.focus();
          },
        );
        pin.dataset.measure = key;
        pin.setAttribute('aria-pressed', String(pinned));
      }
      grid.append(card);
    }
    results.append(grid);
    if (cards.some((c) => Object.keys(c.measures).length))
      button(results, 'Download comparison', () =>
        download(
          'riscontro-' + source + '.csv',
          acquisitionCsv(cards, source, from, split, through),
          'text/csv',
        ),
      );
  }
  section.onchange = () => {
    measures();
    paint();
  };
  order.onchange = end.onchange = paint;
  span.onchange = () => {
    dates();
    paint();
  };
  dates();
  measures();
  if (focus) order.value = focus.metric;
  paint();
  if (focus) results.querySelector('.highlight-placement')?.focus();
}
