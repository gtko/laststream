import { catalogDisplay, addonKeyOf, pruneAddonCatalogs, readAddonCatalogs, setAddonCatalog, type ManifestCatalogs } from '../data/addonCatalog';
import { isDemo } from '../data/demo';
import { esc } from './util';
import { t } from '../i18n';

interface AddonInfo { name?: string; logo?: string; manifestCatalogs?: ManifestCatalogs | null; [key: string]: unknown }

const WARNING = t('N’ajoute jamais ta clé de débrideur dans l’adresse d’un addon : elle serait appelée depuis cet appareil.');

function hasShowable(manifestCatalogs: ManifestCatalogs | null | undefined) {
  return !!manifestCatalogs && Array.isArray(manifestCatalogs.catalogs) && manifestCatalogs.catalogs.some((c) => catalogDisplay(c) !== 'hidden');
}

const keyOf = (manifestUrl: string) => (manifestUrl ? addonKeyOf(manifestUrl) : '');

function entryOf(manifestUrl: string, info: AddonInfo, home: boolean) {
  const m = info.manifestCatalogs as ManifestCatalogs;
  return {
    manifestUrl,
    name: info.name || t('Addon'),
    logo: info.logo || undefined,
    home,
    catalogs: m.catalogs,
    idPrefixes: m.idPrefixes,
    types: m.types,
    resources: m.resources,
    at: Date.now(),
  };
}

function storedEntry(manifestUrl: string) {
  const key = keyOf(manifestUrl);
  return key ? readAddonCatalogs()[key] : undefined;
}

export function catalogBoxHTML(manifestUrl: string, info: AddonInfo | null | undefined) {
  if (!manifestUrl || !info || !hasShowable(info.manifestCatalogs)) return '<div class="src-cats" hidden></div>';
  const entry = storedEntry(manifestUrl);
  const on = !!entry;
  return '<div class="src-cats">' +
    '<div class="set-row" data-nav><div class="set-row-t"><span class="set-row-l">' + t('Afficher les catalogues de cet addon') + '</span>' +
    '<span class="set-row-d">' + t('Ses catalogues sont lus depuis cet appareil et s’affichent dans l’app.') + '</span></div>' +
    '<div class="set-row-c"><button type="button" class="set-switch" role="switch" data-addon-cat aria-label="' + t('Afficher les catalogues de cet addon') + '"' +
    ' aria-checked="' + (on ? 'true' : 'false') + '"' + (isDemo() ? ' disabled' : '') + '><span class="set-switch-k"></span></button></div></div>' +
    '<div class="src-cats-home"' + (on ? '' : ' hidden') + '><label class="src-toggle"><input type="checkbox" data-addon-cat-home' +
    (entry && entry.home ? ' checked' : '') + '> <span>' + t('Rangée à l’accueil') + '</span></label>' +
    '<span class="set-hint">' + t('Une rangée par catalogue sur l’accueil.') + '</span></div>' +
    '<p class="set-hint src-cats-warn">' + esc(WARNING) + '</p></div>';
}

export function toggleCatalogs(el: Element | null, manifestUrl: string, info: AddonInfo | null | undefined) {
  const button = el as HTMLButtonElement;
  if (button.disabled || !manifestUrl) return;
  const on = button.getAttribute('aria-checked') !== 'true';
  if (!isDemo()) {
    if (!on) setAddonCatalog(keyOf(manifestUrl), null);
    else if (hasShowable(info && info.manifestCatalogs)) setAddonCatalog(keyOf(manifestUrl), entryOf(manifestUrl, info as AddonInfo, false));
  }
  const stored = storedEntry(manifestUrl);
  button.setAttribute('aria-checked', stored ? 'true' : 'false');
  const box = button.closest('.src-cats');
  const row = box && box.querySelector<HTMLElement>('.src-cats-home');
  if (!row) return;
  row.hidden = !stored;
  const home = row.querySelector<HTMLInputElement>('[data-addon-cat-home]');
  if (home) home.checked = !!(stored && stored.home);
}

export function setCatalogHome(el: Element, manifestUrl: string) {
  const checkbox = el as HTMLInputElement;
  const prev = storedEntry(manifestUrl);
  if (!prev || isDemo()) {
    checkbox.checked = false;
    return;
  }
  setAddonCatalog(keyOf(manifestUrl), { ...prev, home: checkbox.checked });
}

export function refreshCatalogs(manifestUrl: string, info: AddonInfo | null | undefined) {
  if (!info || !info.manifestCatalogs || isDemo()) return;
  const prev = storedEntry(manifestUrl);
  if (!prev) return;
  setAddonCatalog(keyOf(manifestUrl), hasShowable(info.manifestCatalogs) ? entryOf(manifestUrl, info, prev.home) : null);
}

export function pruneCatalogsFor(sources: unknown) {
  if (!Array.isArray(sources) || isDemo()) return;
  pruneAddonCatalogs((sources as { url?: unknown }[]).filter((s) => s && typeof s.url === 'string' && s.url).map((s) => addonKeyOf(s.url as string)));
}
