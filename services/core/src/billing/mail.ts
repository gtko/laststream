/**
 * E-mails de l'abonnement (service en ligne). Envoi par un `Mailer` injecté : sous Workers, le binding Cloudflare Email
 * Service (`send_email`, nom EMAIL) ; ailleurs (Node, auto-hébergé, tests) absent ou factice, et rien n'est envoyé.
 */

import { renderBrandedEmail } from '../mail/layout.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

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
  const html = renderBrandedEmail({
    lang: 'fr',
    preheader: 'Ton abonnement est actif. Il ne reste qu’à créer ton compte.',
    eyebrow: 'Laststream · Abonnement actif',
    title: 'Merci de soutenir',
    titleAccent: 'Laststream.',
    intro: 'Ton abonnement est actif. Crée ton compte avec le bouton ci-dessous : le lien est personnel et ne sert qu’une fois.',
    button: { label: 'Créer mon compte', href: link },
    steps: {
      heading: 'Ensuite, en 3 minutes',
      items: [
        { title: 'Crée ton compte', text: 'Ton abonnement y est déjà rattaché.' },
        { title: 'Ajoute tes sources', text: 'Plex, Jellyfin, Emby, un dossier du NAS ou tes add-ons.' },
        { title: 'Lance un film', text: 'Sur le web, Windows, Android ou ta TV.' },
      ],
    },
    fallback: { label: 'Le bouton ne marche pas ? Ouvre', href: link },
    notes: [
      'Tu peux gérer ou résilier ton abonnement à tout moment depuis les réglages de l’app.',
      'Thanks for supporting Laststream! Your subscription is active: create your account with the one-time link above.',
    ],
  });
  return { to, subject: 'Ton lien pour créer ton compte Laststream', text, html };
}
