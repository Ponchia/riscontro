import type { Suggestion } from '../content/report.js';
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
type Facts = { place: string; date: string; times: string; count: number; goal: string };
/** Texts for creators. They never contain a title, a topic or the name of a link. */
const creatorCopy = {
  en: {
    locale: 'en-GB',
    published: 'Published',
    before: 'week before',
    missing: 'not entered yet',
    enter: 'Enter the number with one tap:',
    change: 'Change the number or answer the suggestion:',
    suggestion: 'One thing to try',
    howMany: 'How many did you get that week? Choose a number.',
    other: 'Another number',
    save: 'Save',
    saved: 'Saved',
    done: 'Done for this week. A new suggestion comes on Monday.',
    didIt: 'Done',
    notForMe: 'Not for me',
    open: 'Open your workspace',
    names: 'Content in your workspace names the post or topic.',
    follow: (f: Facts) =>
      `Follow up on your post of ${f.date} (${f.place}). It got ${f.times}× your usual result.`,
    pace: (f: Facts) =>
      `Your post of ${f.date} (${f.place}) is off to a strong start. Answer its comments today.`,
    again: (f: Facts) =>
      `Share your post of ${f.date} (${f.place}) again. It got ${f.times}× your usual result.`,
    gap: (f: Facts) => `Publish something small this week. Your last post was on ${f.date}.`,
    topic: (f: Facts) =>
      `Write about your strongest topic again. It typically gets ${f.times}× your usual result.`,
    format: (f: Facts) =>
      `Use your strongest format again. It typically gets ${f.times}× your usual result.`,
    weekday: (f: Facts) =>
      `Publish on your strongest weekday. It typically gets ${f.times}× your usual result.`,
    link: (f: Facts) => `Write more like the post whose link brought you ${f.count} ${f.goal}.`,
    none: 'Nothing new stands out this week. Keep publishing.',
    start: 'Add the places you publish. You then see which posts do better than usual.',
  },
  it: {
    locale: 'it-IT',
    published: 'Pubblicati',
    before: 'settimana precedente',
    missing: 'non ancora inserito',
    enter: 'Inserisci il numero con un tocco:',
    change: 'Correggi il numero o rispondi al suggerimento:',
    suggestion: 'Una cosa da provare',
    howMany: 'Quanti risultati hai avuto in quella settimana? Scegli un numero.',
    other: 'Un altro numero',
    save: 'Salva',
    saved: 'Salvato',
    done: 'Fatto per questa settimana. Lunedì arriva un nuovo suggerimento.',
    didIt: 'Fatto',
    notForMe: 'Non fa per me',
    open: 'Apri il tuo spazio',
    names: 'In Contenuti, nel tuo spazio, trovi il post o l’argomento.',
    follow: (f: Facts) =>
      `Dai un seguito al tuo post del ${f.date} (${f.place}). Ha ottenuto ${f.times}× il tuo risultato abituale.`,
    pace: (f: Facts) =>
      `Il tuo post del ${f.date} (${f.place}) è partito molto bene. Rispondi oggi ai commenti.`,
    again: (f: Facts) =>
      `Riproponi il tuo post del ${f.date} (${f.place}). Ha ottenuto ${f.times}× il tuo risultato abituale.`,
    gap: (f: Facts) =>
      `Pubblica qualcosa di breve questa settimana. Il tuo ultimo post è del ${f.date}.`,
    topic: (f: Facts) =>
      `Scrivi ancora sul tuo argomento più forte. Di solito ottiene ${f.times}× il tuo risultato abituale.`,
    format: (f: Facts) =>
      `Usa ancora il tuo formato più forte. Di solito ottiene ${f.times}× il tuo risultato abituale.`,
    weekday: (f: Facts) =>
      `Pubblica nel tuo giorno migliore. Di solito ottiene ${f.times}× il tuo risultato abituale.`,
    link: (f: Facts) =>
      `Scrivi un altro post come quello con il link più efficace. Risultato: ${f.count} ${f.goal}.`,
    none: 'Questa settimana non emerge nulla di nuovo. Continua a pubblicare.',
    start: 'Aggiungi i posti in cui pubblichi. Vedrai quali post vanno meglio del solito.',
  },
  de: {
    locale: 'de-CH',
    published: 'Veröffentlicht',
    before: 'Vorwoche',
    missing: 'noch nicht eingetragen',
    enter: 'Zahl mit einem Tippen eintragen:',
    change: 'Zahl ändern oder auf den Vorschlag antworten:',
    suggestion: 'Eine Idee für diese Woche',
    howMany: 'Wie viele waren es in dieser Woche? Wähle eine Zahl.',
    other: 'Andere Zahl',
    save: 'Speichern',
    saved: 'Gespeichert',
    done: 'Für diese Woche erledigt. Am Montag kommt ein neuer Vorschlag.',
    didIt: 'Erledigt',
    notForMe: 'Nichts für mich',
    open: 'Arbeitsbereich öffnen',
    names:
      'Unter Inhalte in deinem Arbeitsbereich steht, welcher Beitrag oder welches Thema es ist.',
    follow: (f: Facts) =>
      `Knüpfe an deinen Beitrag vom ${f.date} (${f.place}) an. Er erreichte ${f.times}× dein übliches Ergebnis.`,
    pace: (f: Facts) =>
      `Dein Beitrag vom ${f.date} (${f.place}) startet sehr gut. Beantworte heute die Kommentare.`,
    again: (f: Facts) =>
      `Teile deinen Beitrag vom ${f.date} (${f.place}) noch einmal. Er erreichte ${f.times}× dein übliches Ergebnis.`,
    gap: (f: Facts) =>
      `Veröffentliche diese Woche etwas Kurzes. Dein letzter Beitrag ist vom ${f.date}.`,
    topic: (f: Facts) =>
      `Schreib wieder über dein stärkstes Thema. Es erreicht meist ${f.times}× dein übliches Ergebnis.`,
    format: (f: Facts) =>
      `Nutze wieder dein stärkstes Format. Es erreicht meist ${f.times}× dein übliches Ergebnis.`,
    weekday: (f: Facts) =>
      `Veröffentliche an deinem stärksten Wochentag. Er erreicht meist ${f.times}× dein übliches Ergebnis.`,
    link: (f: Facts) =>
      `Schreib einen weiteren Beitrag wie den mit dem wirksamsten Link. Ergebnis: ${f.count} ${f.goal}.`,
    none: 'Diese Woche fällt nichts Neues auf. Veröffentliche weiter.',
    start: 'Füge hinzu, wo du veröffentlichst. Dann siehst du, was besser läuft als üblich.',
  },
  fr: {
    locale: 'fr-CH',
    published: 'Publications',
    before: 'semaine précédente',
    missing: 'pas encore saisi',
    enter: 'Saisissez le nombre en un geste :',
    change: 'Corrigez le nombre ou répondez à la suggestion :',
    suggestion: 'Une chose à essayer',
    howMany: 'Combien en avez-vous reçu cette semaine-là ? Choisissez un nombre.',
    other: 'Autre nombre',
    save: 'Enregistrer',
    saved: 'Enregistré',
    done: 'C’est fait pour cette semaine. Une nouvelle suggestion arrive lundi.',
    didIt: 'Fait',
    notForMe: 'Pas pour moi',
    open: 'Ouvrir votre espace',
    names: 'Contenus, dans votre espace, indique la publication ou le sujet.',
    follow: (f: Facts) =>
      `Donnez une suite à votre publication du ${f.date} (${f.place}). Elle a obtenu ${f.times}× votre résultat habituel.`,
    pace: (f: Facts) =>
      `Votre publication du ${f.date} (${f.place}) démarre très bien. Répondez aux commentaires aujourd’hui.`,
    again: (f: Facts) =>
      `Repartagez votre publication du ${f.date} (${f.place}). Elle a obtenu ${f.times}× votre résultat habituel.`,
    gap: (f: Facts) =>
      `Publiez quelque chose de court cette semaine. Votre dernière publication date du ${f.date}.`,
    topic: (f: Facts) =>
      `Revenez sur votre sujet le plus fort. Il obtient en général ${f.times}× votre résultat habituel.`,
    format: (f: Facts) =>
      `Reprenez votre format le plus fort. Il obtient en général ${f.times}× votre résultat habituel.`,
    weekday: (f: Facts) =>
      `Publiez le jour qui vous réussit le mieux. Il obtient en général ${f.times}× votre résultat habituel.`,
    link: (f: Facts) =>
      `Écrivez une autre publication comme celle dont le lien a le mieux marché. Résultat : ${f.count} ${f.goal}.`,
    none: 'Rien de nouveau ne ressort cette semaine. Continuez à publier.',
    start: 'Ajoutez les endroits où vous publiez. Vous verrez ce qui marche mieux que d’habitude.',
  },
};
type Language = keyof typeof creatorCopy;
const spoken = (language: string): Language =>
  Object.hasOwn(creatorCopy, language) ? (language as Language) : 'en';
const goalName = (language: Language, goal: string) => copy[language].goals[goals.indexOf(goal)]!;
const dayName = (language: Language, date: string) =>
  new Date(date + 'T12:00Z').toLocaleDateString(creatorCopy[language].locale, {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
  });
export const weekLabel = (language: string, from: string, to: string) =>
  dayName(spoken(language), from) + ' – ' + dayName(spoken(language), to);
export function noteCopy(language: string) {
  const chosen = spoken(language);
  return {
    ...creatorCopy[chosen],
    language: chosen,
    goal: (goal: string) => goalName(chosen, goal),
  };
}
const kinds = ['follow', 'pace', 'again', 'gap', 'topic', 'format', 'weekday', 'link'] as const;
export function adviceText(
  language: string,
  goal: string,
  advice: Pick<Suggestion, 'key' | 'facts'>,
  empty: boolean,
) {
  const chosen = spoken(language),
    c = creatorCopy[chosen];
  const kind = kinds.find((entry) => advice.key.startsWith(entry + ':'));
  if (!kind || !advice.facts) return empty ? c.start : c.none;
  const { place = '', date, multiple, count = 0 } = advice.facts;
  const name = goalName(chosen, goal);
  return c[kind]({
    place,
    date: date ? dayName(chosen, date) : '',
    times: multiple?.toLocaleString(c.locale) ?? '',
    count,
    goal: chosen === 'de' ? name : name.toLowerCase(),
  });
}
/** One result, one suggestion and one link. Titles stay in the workspace. */
export function creatorBriefing(
  language: string,
  goal: string,
  week: { published: number; before: number; empty: boolean },
  advice: Pick<Suggestion, 'key' | 'facts'>,
  current: Checkin,
  prior: Checkin | undefined,
) {
  const chosen = spoken(language),
    t = copy[chosen],
    c = creatorCopy[chosen];
  const line = (name: string, now: number | string, then: number | null | undefined) =>
    name + ' · ' + now + (then == null ? '' : ' (' + c.before + ': ' + then + ')');
  const named = advice.facts && !advice.key.startsWith('gap:');
  return {
    subject: t.subject,
    account: t.account,
    invite: current.outcomes === null ? c.enter : c.change,
    lines: [
      line(goalName(chosen, goal), current.outcomes ?? c.missing, prior?.outcomes),
      line(c.published, week.published, week.before),
      '',
      c.suggestion +
        (chosen === 'fr' ? ' : ' : ': ') +
        adviceText(chosen, goal, advice, week.empty),
      ...(named ? [c.names] : []),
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
    invite: undefined,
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
