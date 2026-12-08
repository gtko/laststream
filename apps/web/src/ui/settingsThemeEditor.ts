/* Réglages > Apparence : « Mes ambiances ». Créer ou modifier une ambiance (4 couleurs + police des titres, aperçu en
 * direct sur toute l'application), l'exporter en fichier .lstheme, copier un lien de partage, et importer un fichier
 * .lstheme, un code, ou la palette d'un thème CSS Jellyfin/Emby ou d'un skin Kodi (data/themeImport.ts, sur l'appareil).
 * Rendu dans le panneau Apparence (settings-appearance.js) ; styles : styles/settings-appearance.css. */
import { applyTheme, readPalette, readTheme, removeCustomPalette, savePalette, upsertCustomPalette } from '../data/theme';
import { contrastRatio, decodeTheme, encodeTheme, sanitizePalette, themeFile, TITLE_FONTS, type PaletteDef } from '../data/palettes';
import { guessFromFile } from '../data/themeImport';
import { pushPrefs } from '../data/auth';
import { detailEl, toast } from './dom.js';
import { esc } from './util.js';
import { t as tr } from '../i18n';

type ColorKey = keyof PaletteDef['colors'] & ('bg' | 'surface' | 'text' | 'accent');
const FIELDS: ReadonlyArray<readonly [ColorKey, string]> = [['bg', tr('Fond')], ['surface', tr('Surfaces')], ['text', tr('Texte')], ['accent', tr('Accent')]];
const MAX_FILE_BYTES = 512 * 1024;

const q = <T extends HTMLElement = HTMLElement>(sel: string): T | null => (detailEl ? detailEl.querySelector<T>(sel) : null);

/** Lien qui ouvre Laststream et ajoute l'ambiance (ui/themeLink.ts). */
export const shareLink = (p: PaletteDef): string => location.origin + location.pathname + '?theme=' + encodeTheme(p);

const btn = (attr: string, label: string, cls = ''): string =>
  '<button type="button" class="btn btn-ghost btn-sm' + cls + '" ' + attr + '>' + esc(label) + '</button>';

/** Barre « Mes ambiances » : actions générales, puis actions sur l'ambiance personnelle choisie. */
export function customBar(): string {
  const mine = readPalette().origin === 'perso';
  return '<div class="set-ap-mine" data-nav>' + btn('data-ap-new', tr('Créer une ambiance')) + btn('data-ap-import', tr('Importer')) +
    (mine
      ? btn('data-ap-edit', tr('Modifier')) + btn('data-ap-export', tr('Exporter .lstheme')) + btn('data-ap-share', tr('Copier le lien')) +
        btn('data-ap-delete', tr('Supprimer'), ' set-ap-del')
      : '') +
    '</div><div class="set-ap-editor" data-ap-editor hidden></div><div class="set-ap-import" data-ap-importer hidden></div>';
}

/** Formulaire de l'éditeur, prérempli. */
function editorHTML(p: PaletteDef, note?: string): string {
  const font = p.fontTitle || 'Sora';
  const colors = FIELDS.map(([k, label]) =>
    '<div class="set-ap-ed-c" data-nav><label class="set-ap-lbl" for="ap-ed-' + k + '">' + esc(label) + '</label>' +
    '<input type="color" class="set-ap-ed-sw" id="ap-ed-' + k + '" name="' + k + '" value="' + esc(p.colors[k]) + '"></div>').join('');
  return '<form class="set-ap-ed" data-ap-form novalidate>' +
    (note ? '<p class="set-ap-ed-note">' + esc(note) + '</p>' : '') +
    '<div class="set-ap-ed-row" data-nav><label class="set-ap-lbl" for="ap-ed-name">' + esc(tr('Nom')) + '</label>' +
      '<input class="set-input" id="ap-ed-name" name="name" maxlength="40" value="' + esc(p.origin === 'perso' ? p.name : tr('Mon ambiance')) + '"></div>' +
    '<div class="set-ap-ed-colors">' + colors + '</div>' +
    '<div class="set-ap-ed-row" data-nav><label class="set-ap-lbl" for="ap-ed-font">' + esc(tr('Police des titres')) + '</label>' +
      '<select class="set-input" id="ap-ed-font" name="fontTitle">' + TITLE_FONTS.map((f) => '<option' + (f === font ? ' selected' : '') + '>' + esc(f) + '</option>').join('') + '</select></div>' +
    '<p class="set-ap-ed-check" data-ap-check role="status"></p>' +
    '<div class="set-ap-ed-actions" data-nav><button type="submit" class="btn btn-primary btn-sm">' + esc(tr('Enregistrer')) + '</button>' +
      btn('data-ap-cancel', tr('Annuler')) + '</div></form>';
}

/** Ambiance décrite par le formulaire (validée comme une ambiance importée). */
function draftOf(form: HTMLFormElement): PaletteDef | null {
  const f = new FormData(form);
  const colors = Object.fromEntries(FIELDS.map(([k]) => [k, String(f.get(k) ?? '')]));
  return sanitizePalette({ name: String(f.get('name') ?? ''), colors, fontTitle: String(f.get('fontTitle') ?? '') });
}

/** Aperçu en direct + message de lisibilité (les textes sont de toute façon ajustés pour rester lisibles). */
function preview(): void {
  const form = q<HTMLFormElement>('[data-ap-form]');
  const p = form ? draftOf(form) : null;
  if (!p) return;
  applyTheme(readTheme(), document.documentElement, p);
  const r = contrastRatio(p.colors.text, p.colors.bg);
  const check = q('[data-ap-check]');
  const v = r.toFixed(1).replace('.', ',');
  if (check) check.textContent = r >= 4.5 ? tr('Texte bien lisible, contraste {r} sur 1.', { r: v }) : tr('Texte peu contrasté ({r} sur 1) : il sera ajusté pour rester lisible.', { r: v });
}

/** Montre un des deux tiroirs (éditeur ou import) avec ce contenu, et cache l'autre. */
function openDrawer(which: 'editor' | 'importer', html: string): HTMLElement | null {
  const box = q(which === 'editor' ? '[data-ap-editor]' : '[data-ap-importer]');
  const other = q(which === 'editor' ? '[data-ap-importer]' : '[data-ap-editor]');
  if (!box) return null;
  if (other) other.hidden = true;
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, valeurs échappées par esc
  box.innerHTML = html;
  box.hidden = false;
  return box;
}

/** Ouvre l'éditeur sur une ambiance (l'actuelle, ou une palette importée). */
export function openEditor(p: PaletteDef, note?: string): void {
  const box = openDrawer('editor', editorHTML(p, note));
  if (!box) return;
  preview();
  box.querySelector<HTMLInputElement>('#ap-ed-name')?.focus();
}

function closeEditor(): void {
  const box = q('[data-ap-editor]');
  if (box) { box.hidden = true; box.textContent = ''; }
  applyTheme(readTheme());
}

function importerHTML(): string {
  return '<div class="set-ap-imp" data-nav>' +
    '<p class="set-row-d">' + esc(tr('Fichier .lstheme, code ou lien de partage, feuille CSS d’un thème Jellyfin ou Emby, ou couleurs d’un skin Kodi (colors/defaults.xml). Seules les couleurs sont gardées, tout se passe sur cet appareil.')) + '</p>' +
    '<label class="btn btn-ghost btn-sm set-ap-file">' + esc(tr('Choisir un fichier')) +
      '<input type="file" class="sr-only" data-ap-file accept=".lstheme,.json,.css,.xml,.txt,text/css,application/json,text/xml"></label>' +
    '<label class="set-ap-lbl" for="ap-imp-code">' + esc(tr('Ou colle un code, un lien ou le contenu du fichier')) + '</label>' +
    '<textarea class="set-input set-ap-code" id="ap-imp-code" rows="3" spellcheck="false" data-ap-code></textarea>' +
    '<p class="set-ap-err" data-ap-imp-err role="alert" hidden>' + esc(tr('Aucune couleur exploitable dans ce contenu.')) + '</p>' +
    '<button type="button" class="btn btn-primary btn-sm" data-ap-read>' + esc(tr('Lire')) + '</button></div>';
}

let rerender: (() => void) | null = null;
/** Le panneau Apparence fournit sa fonction de rendu (galerie à jour après ajout ou suppression). */
export function onPalettesChanged(fn: () => void): void { rerender = fn; }

/** Ajoute (ou remplace) une ambiance personnelle, la choisit et l'applique. */
function addPalette(p: PaletteDef): void {
  upsertCustomPalette(p);
  savePalette(p.id);
  applyTheme(readTheme());
  pushPrefs();
  rerender?.();
}

/**
 * Texte importé → ambiance : un .lstheme ou un code s'ajoute tel quel ; un CSS ou un XML de Kodi ouvre l'éditeur avec
 * la palette devinée, à ajuster et nommer. Rien d'exploitable : false.
 */
export function importText(text: string): boolean {
  const theme = decodeTheme(text);
  if (theme) {
    addPalette(theme);
    toast(tr('Ambiance « {name} » ajoutée.', { name: theme.name }));
    return true;
  }
  const guess = guessFromFile(text);
  const draft = guess && sanitizePalette({ name: tr('Ambiance importée'), colors: guess.colors });
  if (!guess || !draft) return false;
  openEditor(draft, tr('{n} couleurs trouvées, 4 retenues. Ajuste-les si besoin, puis enregistre.', { n: guess.found }));
  return true;
}

function showImportResult(ok: boolean): void {
  const err = q('[data-ap-imp-err]');
  if (err) err.hidden = ok;
}

function download(p: PaletteDef): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([themeFile(p)], { type: 'application/json' }));
  a.download = p.id.replace(/^perso-/, '') + '.lstheme';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

async function copyLink(p: PaletteDef): Promise<void> {
  const link = shareLink(p);
  try {
    await navigator.clipboard.writeText(link);
    toast(tr('Lien copié : il ajoute « {name} » à qui l’ouvre.', { name: p.name }));
  } catch {
    // Presse-papiers refusé : le lien s'affiche, sélectionné, à copier à la main.
    const box = openDrawer('importer', '<label class="set-ap-lbl" for="ap-share">' + esc(tr('Lien de partage')) + '</label><input class="set-input" id="ap-share" readonly value="' + esc(link) + '">');
    box?.querySelector<HTMLInputElement>('#ap-share')?.select();
  }
}

function deleteCurrent(p: PaletteDef): void {
  removeCustomPalette(p.id);
  savePalette('laststream');
  applyTheme(readTheme());
  pushPrefs();
  toast(tr('Ambiance « {name} » supprimée.', { name: p.name }));
  rerender?.();
}

/** Boutons de « Mes ambiances » : attribut → action sur l'ambiance choisie. */
const ACTIONS: Record<string, (cur: PaletteDef) => void> = {
  'data-ap-new': (cur) => openEditor(cur),
  'data-ap-edit': (cur) => openEditor(cur),
  'data-ap-cancel': () => closeEditor(),
  'data-ap-export': (cur) => download(cur),
  'data-ap-share': (cur) => void copyLink(cur),
  'data-ap-delete': (cur) => deleteCurrent(cur),
  'data-ap-import': () => { openDrawer('importer', importerHTML()); },
  'data-ap-read': () => showImportResult(importText(q<HTMLTextAreaElement>('[data-ap-code]')?.value ?? '')),
};
const ACTION_SEL = Object.keys(ACTIONS).map((a) => '[' + a + ']').join(',');

detailEl?.addEventListener('click', (e) => {
  const t = e.target;
  if (!(t instanceof Element) || !t.closest('.set-ap')) return;
  const el = t.closest(ACTION_SEL);
  const name = el && Object.keys(ACTIONS).find((a) => el.hasAttribute(a));
  if (!name) return;
  e.preventDefault();
  ACTIONS[name]!(readPalette());
});

detailEl?.addEventListener('input', (e) => {
  if (e.target instanceof Element && e.target.closest('[data-ap-form]')) preview();
});

detailEl?.addEventListener('change', (e) => {
  const t = e.target;
  if (t instanceof Element && t.closest('[data-ap-form]')) { preview(); return; }
  const file = t instanceof HTMLInputElement && t.dataset.apFile !== undefined ? t.files?.[0] : undefined;
  if (!file) return;
  if (file.size > MAX_FILE_BYTES) { showImportResult(false); return; }
  void file.text().then((text) => showImportResult(importText(text)));
});

detailEl?.addEventListener('submit', (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || form.dataset.apForm === undefined) return;
  e.preventDefault();
  const p = draftOf(form);
  if (!p) return;
  addPalette(p);
  toast(tr('Ambiance « {name} » enregistrée.', { name: p.name }));
});
