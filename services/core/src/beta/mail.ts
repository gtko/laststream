import type { MailMessage } from '../billing/mail.js';
import { renderBrandedEmail } from '../mail/layout.js';

interface Wording {
  locale: string;
  subject: string;
  preheader: (code: string) => string;
  eyebrow: string;
  title: string;
  titleAccent: string;
  intro: string;
  keyLabel: string;
  deadline: (date: string) => string;
  button: string;
  stepsHeading: string;
  steps: Array<{ title: string; text: string }>;
  fallback: string;
  validity: (date: string | null) => string;
  ignore: string;
}

const FR: Wording = {
  locale: 'fr-FR',
  subject: 'Ta clé d’accès à la bêta de Laststream',
  preheader: (code) => `Ta clé ${code} t’attend. Active-la sous 72 h pour un an d’accès.`,
  eyebrow: 'Laststream · Bêta privée',
  title: 'Une clé. Un accès.',
  titleAccent: 'Il est à toi.',
  intro: 'Bienvenue dans la bêta de Laststream : tu fais partie des premiers à entrer. Ta clé est personnelle et ne sert qu’une fois.',
  keyLabel: 'Ta clé',
  deadline: (date) => `À activer avant le ${date}`,
  button: 'Créer mon compte',
  stepsHeading: 'Ensuite, en 3 minutes',
  steps: [
    { title: 'Crée ton compte', text: 'La clé est déjà remplie quand tu ouvres le lien.' },
    { title: 'Ajoute tes sources', text: 'Plex, Jellyfin, Emby, un dossier du NAS ou tes add-ons.' },
    { title: 'Lance un film', text: 'Sur le web, Windows, Android ou ta TV.' },
  ],
  fallback: 'Le bouton ne marche pas ? Ouvre',
  validity: (date) =>
    `Active-la sous 72 h${date === null ? '' : ` (avant le ${date}, heure de Paris)`} : passé ce délai, elle retourne dans le stock et quelqu’un d’autre pourra la prendre. Une fois activée, ton accès dure 1 an.`,
  ignore: 'Tu n’as rien demandé ? Ignore ce message, aucun compte n’a été créé.',
};

const EN: Wording = {
  locale: 'en-GB',
  subject: 'Your Laststream beta access key',
  preheader: (code) => `Your key ${code} is waiting. Activate it within 72 hours for a year of access.`,
  eyebrow: 'Laststream · Private beta',
  title: 'One key. One way in.',
  titleAccent: 'It’s yours.',
  intro: 'Welcome to the Laststream beta: you are among the first in. Your key is personal and works only once.',
  keyLabel: 'Your key',
  deadline: (date) => `Activate before ${date}`,
  button: 'Create my account',
  stepsHeading: 'Then, in 3 minutes',
  steps: [
    { title: 'Create your account', text: 'The key is already filled in when you open the link.' },
    { title: 'Add your sources', text: 'Plex, Jellyfin, Emby, a NAS folder or your add-ons.' },
    { title: 'Start a film', text: 'On the web, Windows, Android or your TV.' },
  ],
  fallback: 'Button not working? Open',
  validity: (date) =>
    `Activate it within 72 hours${date === null ? '' : ` (before ${date}, Paris time)`}: after that it goes back into the pool and someone else can claim it. Once activated, your access lasts 1 year.`,
  ignore: 'Did not ask for this? Ignore this message, no account was created.',
};

function formatDate(ms: number | undefined, locale: string): string | null {
  if (ms === undefined || !Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(new Date(ms));
}

/**
 * E-mail de la clé bêta : la clé en clair, le lien vers l'écran « Rejoindre » de l'app et la limite d'activation (72 h ;
 * une fois activée, l'accès dure 1 an). Français, ou anglais pour toute autre langue.
 */
export function betaKeyEmail(to: string, code: string, link: string, lang: string, expiresAt?: number): MailMessage {
  const w = lang === 'fr' ? FR : EN;
  const date = formatDate(expiresAt, w.locale);
  const validity = w.validity(date);
  const text = [
    `${w.title} ${w.titleAccent}`,
    '',
    w.intro,
    '',
    `${w.keyLabel} : ${code}`,
    '',
    `${w.button} : ${link}`,
    '',
    ...w.steps.map((s, i) => `${i + 1}. ${s.title} : ${s.text}`),
    '',
    validity,
    '',
    w.ignore,
  ].join('\n');
  const html = renderBrandedEmail({
    lang: lang === 'fr' ? 'fr' : 'en',
    preheader: w.preheader(code),
    eyebrow: w.eyebrow,
    title: w.title,
    titleAccent: w.titleAccent,
    intro: w.intro,
    highlight: { label: w.keyLabel, value: code, ...(date === null ? {} : { note: w.deadline(date) }) },
    button: { label: w.button, href: link },
    steps: { heading: w.stepsHeading, items: w.steps },
    fallback: { label: w.fallback, href: link },
    notes: [validity, w.ignore],
  });
  return { to, subject: w.subject, text, html };
}
