/* Lien de partage d'une ambiance (?theme=lstheme1.…, ui/settingsThemeEditor.ts) : à l'ouverture, l'ambiance est
 * ajoutée aux ambiances du profil (sans être appliquée), le paramètre retiré de l'adresse, et Réglages > Apparence
 * s'ouvre pour la montrer. Chargé à la demande par main.js, seulement quand l'adresse en contient une. */
import { decodeTheme, type PaletteDef } from '../data/palettes';
import { upsertCustomPalette } from '../data/theme';
import { pushPrefs } from '../data/auth';
import { toast } from './dom.js';
import { t as tr } from '../i18n';

/** Retire ?theme= de l'adresse et renvoie l'ambiance qu'il décrit (null si le code est abîmé). */
export function takeThemeParam(): PaletteDef | null {
  const url = new URL(location.href);
  const code = url.searchParams.get('theme') ?? '';
  url.searchParams.delete('theme');
  history.replaceState(history.state, '', url.pathname + url.search + '#/settings');
  return decodeTheme(code);
}

/** Réglages s'ouvre sur « Compte » : on passe à « Apparence » dès que la page est là (3 s au plus). */
function openAppearance(tries = 0): void {
  const tab = document.querySelector<HTMLElement>('[data-set-cat="appearance"]');
  if (tab) { tab.click(); return; }
  if (tries < 30) setTimeout(() => openAppearance(tries + 1), 100);
}

export function receiveThemeLink(): void {
  const theme = takeThemeParam();
  if (!theme) { toast(tr('Ce lien d’ambiance est incomplet ou abîmé.')); return; }
  upsertCustomPalette(theme);
  pushPrefs();
  toast(tr('Ambiance « {name} » ajoutée : choisis-la dans Apparence.', { name: theme.name }));
  location.hash = '#/settings';
  setTimeout(() => openAppearance(), 100);
}
