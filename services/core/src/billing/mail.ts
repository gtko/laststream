/**
 * E-mails de l'abonnement (service en ligne). Envoi par un `Mailer` injecté : sous Workers, le binding Cloudflare Email
 * Service (`send_email`, nom EMAIL) ; ailleurs (Node, auto-hébergé, tests) absent ou factice, et rien n'est envoyé.
 */

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** E-mail du lien d'inscription envoyé après un paiement sans compte (français, puis une ligne en anglais). */
export function signupLinkEmail(to: string, link: string): MailMessage {
  const text = [
    'Merci de soutenir Laststream !',
    '',
    'Ton abonnement est actif. Crée ton compte avec ce lien (valable une seule fois) :',
    link,
    '',
    'Tu peux gérer ou résilier ton abonnement à tout moment depuis les réglages de l’app.',
    '',
    '—',
    'Thanks for supporting Laststream! Create your account with this one-time link:',
    link,
  ].join('\n');
  const a = `<a href="${esc(link)}">${esc(link)}</a>`;
  const html =
    '<p>Merci de soutenir Laststream !</p>' +
    `<p>Ton abonnement est actif. Crée ton compte avec ce lien (valable une seule fois) :</p><p><a href="${esc(link)}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#ff5a36;color:#fff;text-decoration:none;font-weight:600">Créer mon compte</a></p>` +
    `<p style="color:#666;font-size:13px">Ou copie cette adresse : ${a}</p>` +
    '<p>Tu peux gérer ou résilier ton abonnement à tout moment depuis les réglages de l’app.</p>' +
    `<hr><p style="color:#666;font-size:13px">Thanks for supporting Laststream! Create your account with this one-time link: ${a}</p>`;
  return { to, subject: 'Ton lien pour créer ton compte Laststream', text, html };
}
