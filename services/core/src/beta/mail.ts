import type { MailMessage } from '../billing/mail.js';
import { BETA_KEY_TTL_DAYS } from './keys.js';

const esc = (s: string): string => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

interface Wording {
  subject: string;
  hello: string;
  intro: string;
  keyLabel: string;
  button: string;
  copy: string;
  validity: string;
  ignore: string;
}

const FR: Wording = {
  subject: 'Ta clé d’accès à la bêta de Laststream',
  hello: 'Bienvenue dans la bêta de Laststream.',
  intro: 'Voici ta clé d’invitation. Elle est personnelle et ne sert qu’une fois.',
  keyLabel: 'Ta clé',
  button: 'Créer mon compte',
  copy: 'Ou ouvre cette adresse :',
  validity: `Elle est valable ${BETA_KEY_TTL_DAYS} jours. Passé ce délai, elle retourne dans le stock et quelqu’un d’autre pourra la prendre.`,
  ignore: 'Tu n’as rien demandé ? Ignore ce message, aucun compte n’a été créé.',
};

const EN: Wording = {
  subject: 'Your Laststream beta access key',
  hello: 'Welcome to the Laststream beta.',
  intro: 'Here is your invitation key. It is personal and works only once.',
  keyLabel: 'Your key',
  button: 'Create my account',
  copy: 'Or open this address:',
  validity: `It is valid for ${BETA_KEY_TTL_DAYS} days. After that it goes back into the pool and someone else can claim it.`,
  ignore: 'Did not ask for this? Ignore this message, no account was created.',
};

/** E-mail de la clé bêta : la clé en clair et le lien vers l'écran « Rejoindre » de l'app (français, ou anglais pour toute autre langue). */
export function betaKeyEmail(to: string, code: string, link: string, lang: string): MailMessage {
  const w = lang === 'fr' ? FR : EN;
  const text = [w.hello, '', w.intro, '', `${w.keyLabel} : ${code}`, '', `${w.button} : ${link}`, '', w.validity, '', w.ignore].join('\n');
  const html =
    '<div style="margin:0;padding:32px 16px;background:#0c0b11;font-family:Helvetica,Arial,sans-serif;color:#f4f2f7">' +
    '<div style="max-width:520px;margin:0 auto;padding:32px 28px;background:#13111a;border:1px solid #2e2a3b;border-radius:20px">' +
    '<p style="margin:0 0 20px;font-size:14px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#ff5a36">Laststream · Beta</p>' +
    `<p style="margin:0 0 10px;font-size:22px;font-weight:700;color:#f4f2f7">${esc(w.hello)}</p>` +
    `<p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#b3afc0">${esc(w.intro)}</p>` +
    `<p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;color:#b3afc0">${esc(w.keyLabel)}</p>` +
    `<p style="margin:0 0 26px;padding:18px 12px;background:#0c0b11;border:1px solid #2e2a3b;border-radius:14px;text-align:center;font-family:Menlo,Consolas,monospace;font-size:22px;font-weight:700;letter-spacing:0.08em;color:#f4f2f7">${esc(code)}</p>` +
    `<p style="margin:0 0 22px;text-align:center"><a href="${esc(link)}" style="display:inline-block;padding:14px 28px;border-radius:999px;background:#ff5a36;color:#0c0b11;text-decoration:none;font-size:16px;font-weight:700">${esc(w.button)}</a></p>` +
    `<p style="margin:0 0 20px;font-size:13px;line-height:1.6;color:#b3afc0">${esc(w.copy)} <a href="${esc(link)}" style="color:#ff5a36">${esc(link)}</a></p>` +
    `<p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#b3afc0">${esc(w.validity)}</p>` +
    `<p style="margin:0;font-size:12px;line-height:1.6;color:#8a8598">${esc(w.ignore)}</p>` +
    '</div></div>';
  return { to, subject: w.subject, text, html };
}
