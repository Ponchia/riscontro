import type { Checkin } from './history.js';
import type { perspective } from './signals.js';

const goals = ['bookings', 'enquiries', 'calls', 'orders', 'signups'];
const copy = {
  en: {
    subject: 'Your Riscontro week',
    visits: 'Visits',
    account: 'Open your workspace or turn off these emails at',
    health: 'Site check · errors in sample',
    unknown: 'Incomplete check',
    goals: ['Bookings', 'Enquiries', 'Calls', 'Orders', 'Signups'],
    window: 'Weeks per period',
    incomplete: 'Missing totals or a planned closure. Wait for comparable weeks.',
    quiet: 'Too few outcomes for a reliable trend. Review a longer period.',
    up: 'More outcomes this period.',
    down: 'Fewer outcomes this period.',
    steady: 'Outcomes held steady.',
    page: 'Try the navigation on a phone.',
    search: 'Review the title and description of the affected page.',
    listing: 'Check the website link in your local listing.',
    next: 'Try your main contact or purchase button.',
  },
  it: {
    subject: 'La tua settimana con Riscontro',
    visits: 'Visite',
    account: 'Apri il tuo spazio o disattiva queste email',
    health: 'Controllo del sito · errori nel campione',
    unknown: 'Controllo incompleto',
    goals: ['Prenotazioni', 'Richieste', 'Chiamate', 'Ordini', 'Iscrizioni'],
    window: 'Settimane per periodo',
    incomplete: 'Dati mancanti o chiusura programmata. Attendi due periodi confrontabili.',
    quiet: 'Troppo pochi risultati per valutare la tendenza. Considera un periodo più lungo.',
    up: 'Più risultati in questo periodo.',
    down: 'Meno risultati in questo periodo.',
    steady: 'Risultati stabili.',
    page: 'Prova il menu dal telefono.',
    search: 'Controlla il titolo e la descrizione della pagina nei risultati di ricerca.',
    listing: 'Controlla il link al sito nella scheda della tua attività.',
    next: 'Prova il pulsante principale di contatto o di acquisto.',
  },
  de: {
    subject: 'Deine Woche mit Riscontro',
    visits: 'Besuche',
    account: 'Arbeitsbereich öffnen oder diese E-Mails abbestellen',
    health: 'Websiteprüfung · Fehler in der Stichprobe',
    unknown: 'Unvollständige Prüfung',
    goals: ['Buchungen', 'Anfragen', 'Anrufe', 'Bestellungen', 'Anmeldungen'],
    window: 'Wochen pro Zeitraum',
    incomplete: 'Fehlende Werte oder Betriebsferien. Warte auf vergleichbare Wochen.',
    quiet: 'Zu wenige Ergebnisse für einen Trend. Wähle einen längeren Zeitraum.',
    up: 'Mehr Ergebnisse in diesem Zeitraum.',
    down: 'Weniger Ergebnisse in diesem Zeitraum.',
    steady: 'Die Ergebnisse sind stabil.',
    page: 'Teste die Navigation auf dem Handy.',
    search: 'Prüfe Titel und Beschreibung der Seite in den Suchergebnissen.',
    listing: 'Prüfe den Link zur Website in deinem Firmeneintrag.',
    next: 'Teste die Kontakt- oder Kaufschaltfläche.',
  },
  fr: {
    subject: 'Votre semaine avec Riscontro',
    visits: 'Visites',
    account: 'Ouvrir votre espace ou désactiver ces courriels',
    health: 'Vérification du site · erreurs dans l’échantillon',
    unknown: 'Vérification incomplète',
    goals: ['Rendez-vous', 'Demandes', 'Appels', 'Commandes', 'Inscriptions'],
    window: 'Semaines par période',
    incomplete: 'Données manquantes ou fermeture prévue. Attendez deux périodes comparables.',
    quiet: 'Trop peu de résultats pour établir une tendance. Choisissez une période plus longue.',
    up: 'Plus de résultats sur cette période.',
    down: 'Moins de résultats sur cette période.',
    steady: 'Résultats stables.',
    page: 'Testez le menu sur un téléphone.',
    search: 'Vérifiez le titre et la description de la page dans les résultats de recherche.',
    listing: 'Vérifiez le lien de votre fiche vers le site.',
    next: 'Testez le bouton de contact ou d’achat.',
  },
};
const creatorCopy = {
  it: {
    published: 'Pubblicati',
    before: 'settimana precedente',
    best: 'Post recenti sopra il tuo risultato abituale',
    open: 'Apri “Content” per vedere quali.',
    none: 'Apri “Content” per confrontare i tuoi post recenti.',
  },
  de: {
    published: 'Veröffentlicht',
    before: 'Vorwoche',
    best: 'Neuere Beiträge über deinem üblichen Ergebnis',
    open: 'Öffne „Content“, um zu sehen, welche.',
    none: 'Öffne „Content“, um deine neueren Beiträge zu vergleichen.',
  },
  fr: {
    published: 'Publications',
    before: 'semaine précédente',
    best: 'Publications récentes au-dessus de votre résultat habituel',
    open: 'Ouvrez « Content » pour voir lesquelles.',
    none: 'Ouvrez « Content » pour comparer vos publications récentes.',
  },
};
/** Counts only. Post titles stay in the workspace. English keeps its own fuller text. */
export function creatorBriefing(
  language: string,
  goal: string,
  week: { published: number; before: number; best: number },
  current: Checkin,
  prior: Checkin | undefined,
) {
  if (!Object.hasOwn(creatorCopy, language)) return;
  const t = copy[language as keyof typeof creatorCopy],
    c = creatorCopy[language as keyof typeof creatorCopy];
  const label = t.goals[goals.indexOf(goal)];
  const line = (name: string, now: number | null, then: number | null | undefined) =>
    name + ' · ' + (now ?? '—') + ' (' + c.before + ': ' + (then ?? '—') + ')';
  return {
    subject: t.subject,
    account: t.account,
    lines: [
      line(c.published, week.published, week.before),
      line(label!, current.outcomes, prior?.outcomes),
      ...(week.best ? [c.best + ' · ' + week.best, c.open] : [c.none]),
    ],
  };
}
export function briefing(
  language: string,
  goal: string,
  current: Checkin,
  trend: ReturnType<typeof perspective>,
  measure?: string,
  audit?: { date: string; errors: number; incomplete: boolean },
) {
  const t = copy[language as keyof typeof copy] ?? copy.en;
  const label = t.goals[goals.indexOf(goal)];
  const task =
    measure === 'page'
      ? t.page
      : measure === 'listing'
        ? t.listing
        : measure && measure !== 'outcomes'
          ? t.search
          : t.next;
  return {
    subject: t.subject,
    account: t.account,
    lines: [
      t.visits +
        ' · ' +
        (current.visits ?? '—') +
        '   ' +
        label +
        ' · ' +
        (current.outcomes ?? '—'),
      t.window +
        ' · ' +
        trend.n +
        (trend.status === 'incomplete' ? '' : '   ' + trend.prior + ' → ' + trend.recent),
      t[trend.status],
      task,
      ...(audit
        ? [
            audit.date +
              ' · ' +
              t.health +
              ' · ' +
              audit.errors +
              (audit.incomplete ? ' · ' + t.unknown : ''),
          ]
        : []),
    ],
  };
}
