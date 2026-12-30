import { decodeTheme, type PaletteDef } from '../data/palettes';
import { upsertCustomPalette } from '../data/theme';
import { pushPrefs } from '../data/auth';
import { toast } from './dom';
import { t as tr } from '../i18n';

export function takeThemeParam(): PaletteDef | null {
  const url = new URL(location.href);
  const code = url.searchParams.get('theme') ?? '';
  url.searchParams.delete('theme');
  history.replaceState(history.state, '', url.pathname + url.search + '#/settings/appearance');
  return decodeTheme(code);
}

export function receiveThemeLink(): void {
  const theme = takeThemeParam();
  if (!theme) { toast(tr('Ce lien d’ambiance est incomplet ou abîmé.')); return; }
  upsertCustomPalette(theme);
  pushPrefs();
  toast(tr('Ambiance « {name} » ajoutée : choisis-la dans Apparence.', { name: theme.name }));
  location.hash = '#/settings/appearance';
}
