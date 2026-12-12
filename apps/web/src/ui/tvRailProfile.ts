/* Menu du profil dans le rail latéral (bureau et TV, même menu) : l'avatar du bas du rail remplace la liste par les actions du
 * profil (changer de profil, statistiques, badges, administration, feedback, déconnexion), comme le menu de l'avatar de l'ancienne
 * barre du haut. Souris : clic sur l'avatar ; télécommande : OK. Retour, flèche gauche ou « ‹ » reviennent à la liste.
 * Les actions réutilisent les attributs gérés par ui/topnav.ts (data-nav-switch, data-nav-feedback, data-nav-logout). */
import { ICON } from './icons';
import { esc } from './util';
import { t } from '../i18n';

/** Ce que le menu propose : changement de profil (compte, profil non verrouillé), compte du serveur (déconnexion),
 * propriétaire (administration), feedback (destination configurée). */
export interface ProfileMenuOptions { canSwitch: boolean; server: boolean; owner: boolean; feedback: boolean }

const link = (href: string, icon: keyof typeof ICON, label: string, id: string) =>
  '<a href="' + href + '" data-go class="tvr-i" data-tvr="' + id + '" aria-label="' + esc(label) + '"><span class="tvr-ico">' + ICON[icon] +
  '</span><span class="tvr-l">' + esc(label) + '</span></a>';

const action = (attr: string, icon: keyof typeof ICON, label: string, id: string) =>
  '<button type="button" class="tvr-i" ' + attr + ' data-tvr="' + id + '" aria-label="' + esc(label) + '"><span class="tvr-ico">' + ICON[icon] +
  '</span><span class="tvr-l">' + esc(label) + '</span></button>';

/** Contenu du menu du profil (masqué tant que l'avatar n'a pas été choisi). Fonction pure, testée. */
export function profileMenuHTML(o: ProfileMenuOptions, name: string): string {
  const items = [
    o.canSwitch ? action('data-nav-switch', 'switch', t('Changer de profil'), 'switch') : '',
    link('#/stats', 'stats', t('Statistiques'), 'stats'),
    link('#/fonctions', 'star', t('Fonctions et badges'), 'features'),
    o.owner ? link('#/admin', 'shield', t('Administration'), 'admin') : '',
    o.feedback ? action('data-nav-feedback', 'feedback', t('Envoyer un feedback'), 'feedback') : '',
    o.server ? action('data-nav-logout', 'logout', t('Se déconnecter'), 'logout') : '',
  ].join('');
  return '<div class="tvr-pmenu" hidden>' +
    '<button type="button" class="tvr-i tvr-pback" data-tvr-back data-tvr="back" aria-label="' + esc(t('Retour au menu')) + '">' +
    '<span class="tvr-ico">' + ICON.back + '</span><span class="tvr-l tvr-who"><span>' + esc(name) + '</span>' +
    '<span class="tvr-sub">' + esc(t('Retour au menu')) + '</span></span></button>' +
    '<div class="tvr-plist">' + items + '</div></div>';
}

/** Bascule le rail entre sa liste et le menu du profil. Rend vrai si l'état a changé. */
export function setProfileMode(rail: HTMLElement, on: boolean): boolean {
  const menu = rail.querySelector<HTMLElement>('.tvr-pmenu');
  if (!menu || rail.classList.contains('is-profile') === on) return false;
  rail.classList.toggle('is-profile', on);
  menu.hidden = !on;
  rail.querySelectorAll<HTMLElement>('.tvr-list, .tvr-foot').forEach((el) => { el.hidden = on; });
  rail.querySelector('[data-tvr-profile]')?.setAttribute('aria-expanded', String(on));
  return true;
}

export const inProfileMode = (rail: HTMLElement): boolean => rail.classList.contains('is-profile');
