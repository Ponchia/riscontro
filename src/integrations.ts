import type { Provider } from './config.js';
import { keyedLabels, platforms, type PlatformId } from './content/platforms.js';
import type { KeyedId } from './content/keyed.js';
import type { OutcomeSource } from './hosted/outcomes.js';

/**
 * What we have seen each integration do with a real account.
 * tested: it read a real account or public source and the numbers arrived.
 * light: the service answered with real data, but one promised part was never seen.
 * untested: it follows the published reference and passes made-up answers only.
 */
export type TestLevel = 'tested' | 'light' | 'untested';
export interface TestState {
  level: TestLevel;
  /** Last day the real check passed. */
  checked?: string;
  /** What is still missing, or what was seen. */
  note?: string;
}
const seen = (checked: string, note?: string): TestState => ({
  level: 'tested',
  checked,
  ...(note ? { note } : {}),
});
const partly = (checked: string, note: string): TestState => ({ level: 'light', checked, note });
const never = (note?: string): TestState => ({ level: 'untested', ...(note ? { note } : {}) });

const today = '2026-12-22';

/** The types make a new integration fail the build until its state is written here. */
export const postStates: Record<PlatformId, TestState> = {
  website: seen(today),
  youtube: seen(today),
  bluesky: seen(today),
  mastodon: seen(today),
  substack: seen(today),
  medium: seen(today),
  devto: seen(today),
  podcast: seen(today),
  hackernews: seen(today),
  stackoverflow: seen(today),
  vimeo: partly(today, 'Posts arrived. The account we read showed no counts.'),
  speakerdeck: seen(today),
  wordpress: seen(today),
  ghost: seen(today),
  tumblr: seen(today),
  dailymotion: seen(today),
  peertube: seen(today),
  mixcloud: seen(today),
  huggingface: seen(today),
  lobsters: seen(today),
  qiita: seen(today),
};
export const keyStates: Record<KeyedId, TestState> = {
  beehiiv: never('beehiiv creates a key only after an identity check.'),
  kit: never(),
  mailchimp: never(),
  brevo: never(),
  mailerlite: never('MailerLite limits API access on its free plan.'),
  buzzsprout: seen(today),
  transistor: never(),
  buttondown: seen(today),
  emailoctopus: never(),
  getresponse: never('GetResponse includes its API in paid plans only.'),
};
export const resultStates: Record<OutcomeSource, TestState> = {
  calcom: never(),
  calendly: partly(today, 'A real key works. No booking has been counted yet.'),
  typeform: never(),
  tally: seen('2026-12-23', 'Link names and test links were read too.'),
  gumroad: partly(today, 'A real key works. No sale has been counted yet.'),
  acuity: never('Acuity includes its API in the Premium plan only.'),
  jotform: never(),
  fillout: never('New accounts open Zite, a newer product. We found no forms there to test.'),
  hubspot: never(),
  eventbrite: never(),
  polar: never(),
  savvycal: never(),
  tidycal: never(),
  luma: never('Luma includes its API in Luma Plus only.'),
  teachable: never('Teachable includes its API from the Growth plan.'),
  opencollective: seen('2026-12-23'),
  stripelinks: partly(
    '2026-12-23',
    'Read from a Stripe test sandbox, link names and test links included. No live account yet.',
  ),
  paddle: never(),
};
export const connectorStates: Record<Provider, TestState> = {
  github: seen(today),
  npm: seen(today),
  artifacthub: seen(today),
  dockerhub: seen(today),
  pypi: seen(today),
  cloudflare: seen(today),
  gsc: seen(today),
  bing: seen(today),
  matomo: seen('2026-12-21', 'Read from one self-hosted installation.'),
  sense6: seen(today),
  plausible: never('Plausible includes its Stats API in the Business plan only.'),
  umami: never('Umami Cloud creates keys only on a paid plan.'),
};
export const fileStates = {
  tiktok: seen(today),
  linkedin: never(),
  x: never(),
  'youtube-studio': never(),
  meta: never(),
} satisfies Record<string, TestState>;
export const toolStates = {
  ga4: never(),
  kofi: never(),
  buymeacoffee: never(),
  payhip: never(),
  stripe: never(),
  slack: never(),
  'github-responses': seen(today),
  dependents: seen(today),
  'youtube-mentions': never(),
  'linkedin-mentions': never(),
} satisfies Record<string, TestState>;

export const testLabel: Record<TestLevel, string> = {
  tested: 'Tested',
  light: 'Lightly tested',
  untested: 'Not tested',
};
/** One plain sentence for the place where someone is about to connect an account. */
export function testText({ level, note }: TestState) {
  if (level === 'tested') return 'Tested with real data.';
  if (level === 'light') return 'Lightly tested. ' + note;
  return (
    'Not tested with a real account yet. Compare the first numbers with the service.' +
    (note ? ' ' + note : '')
  );
}

const names: Record<string, string> = {
  calcom: 'Cal.com',
  calendly: 'Calendly',
  typeform: 'Typeform',
  tally: 'Tally',
  gumroad: 'Gumroad',
  acuity: 'Acuity',
  jotform: 'Jotform',
  fillout: 'Fillout',
  hubspot: 'HubSpot',
  eventbrite: 'Eventbrite',
  polar: 'Polar',
  savvycal: 'SavvyCal',
  tidycal: 'TidyCal',
  luma: 'Luma',
  teachable: 'Teachable',
  opencollective: 'Open Collective',
  stripelinks: 'Stripe Payment Links',
  paddle: 'Paddle',
  github: 'GitHub',
  npm: 'npm',
  artifacthub: 'Artifact Hub',
  dockerhub: 'Docker Hub',
  pypi: 'PyPI',
  cloudflare: 'Cloudflare Web Analytics',
  gsc: 'Google Search Console',
  bing: 'Bing Webmaster Tools',
  matomo: 'Matomo',
  sense6: 'Sense6',
  plausible: 'Plausible',
  umami: 'Umami',
  tiktok: 'TikTok Studio',
  linkedin: 'LinkedIn',
  x: 'X',
  'youtube-studio': 'YouTube Studio',
  meta: 'Meta Business Suite',
  ga4: 'Google Analytics',
  kofi: 'Ko-fi',
  buymeacoffee: 'Buy Me a Coffee',
  payhip: 'Payhip',
  stripe: 'Stripe',
  slack: 'Slack',
  'github-responses': 'GitHub response times',
  dependents: 'Package dependents (deps.dev)',
  'youtube-mentions': 'YouTube mentions',
  'linkedin-mentions': 'LinkedIn mentions',
};
export const serviceName = (id: string) => names[id] ?? id;
export interface Integration extends TestState {
  group: string;
  id: string;
  name: string;
}
export function integrations(): Integration[] {
  const list = (group: string, states: Record<string, TestState>, name = serviceName) =>
    Object.entries(states).map(([id, state]) => ({ group, id, name: name(id), ...state }));
  return [
    ...list('Public accounts', postStates, (id) => platforms[id as PlatformId].label),
    ...list('Newsletters and podcasts, own key', keyStates, (id) => keyedLabels[id] ?? id),
    ...list('Downloaded files', fileStates),
    ...list('Bookings, forms and sales, own key', resultStates),
    ...list('Websites, search and packages', connectorStates),
    ...list('Hosted extras', toolStates),
  ];
}
/** State of a service an owner connects with a key in a hosted workspace. */
export const keyState = (id: string): TestState | undefined =>
  (({ ...connectorStates, ...toolStates, ...resultStates }) as Record<string, TestState>)[id];
