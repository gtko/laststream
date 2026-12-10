/* Téléchargement web « Sur cet appareil » (LAST-498) : dossier choisi (Chrome/Edge bureau) ou téléchargement du navigateur.
 * Ce qui demande un geste de l'utilisateur (permission du dossier, ouverture de l'onglet) est fait AVANT d'attendre le lien :
 * un navigateur bloque un onglet ouvert après une attente réseau. Aucun lien n'est affiché ni journalisé. */
import { resolveDeviceLink, type DownloadTarget, type SourceChoice } from '../downloads/service';
import type { DownloadErrorCode, ResolvedFile } from '../downloads/types';
import { errorMessage } from '../downloads/viewModel';
import { type BrowserTab, browserDownload, CorsBlockedError, folderPickerSupported, folderWritable, getSaveFolder, openBrowserTab, safeFileName, writeToFolder } from '../downloads/webSave';
import { toast } from './dom.js';
import { t as tr } from '../i18n';

/** Dernier segment du chemin du lien, s'il ressemble à un nom de fichier (extension courte). */
type Progress = (text: string | null) => void;
const errCode = (err: unknown, dflt: DownloadErrorCode): DownloadErrorCode => ((err as { code?: DownloadErrorCode } | null)?.code) || dflt;

function nameFromUrl(url: string) {
  try {
    const seg = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    return /\.[a-z0-9]{2,5}$/i.test(seg) ? seg : '';
  } catch (_) {
    return '';
  }
}

/** Nom du fichier enregistré : celui de la source, sinon celui du lien, sinon le titre. */
const fileNameOf = (file: ResolvedFile, label: string): string => safeFileName(file.filename || nameFromUrl(file.url), label + '.mkv');

/** Dossier choisi et accessible, ou null (pas de dossier, navigateur sans File System Access, permission refusée). */
async function writableFolder() {
  if (!folderPickerSupported()) return null;
  const folder = await getSaveFolder();
  if (!folder) return null;
  if (await folderWritable(folder, true)) return folder;
  toast(tr('Accès au dossier « {name} » refusé : le navigateur enregistre le fichier dans son dossier de téléchargements.', { name: folder.name }));
  return null;
}

/** Confie le lien au navigateur : onglet d'attente s'il est ouvert, sinon onglet ouvert maintenant, sinon un bouton à cliquer. */
function handToBrowser(tab: BrowserTab | null, file: ResolvedFile, name: string, label: string) {
  const open = tab || openBrowserTab();
  if (open) {
    open.go(file.url);
    toast(tr('Téléchargement confié au navigateur · {label}', { label }), { ms: 4000 });
    return;
  }
  toast(tr('Le navigateur a bloqué l’ouverture du téléchargement.'), { action: { label: tr('Télécharger'), run: () => browserDownload(file.url, name) }, ms: 15000 });
}

/**
 * Enregistre la source choisie sur l'appareil. À appeler directement depuis le clic de choix (pas d'attente avant).
 * `onProgress(texte)` : avancement à afficher sur le contrôle (null à la fin). Ne lève jamais : les erreurs deviennent des toasts.
 */
export async function saveToDevice(t: DownloadTarget, choice: SourceChoice, label: string, onProgress: Progress = () => undefined): Promise<boolean> {
  // Sans File System Access, l'onglet s'ouvre tout de suite (pendant le clic).
  let tab = folderPickerSupported() ? null : openBrowserTab();
  const folder = tab ? null : await writableFolder();
  if (!folder && !tab) tab = openBrowserTab();
  const ctl = new AbortController();
  let file: ResolvedFile;
  try {
    file = await resolveDeviceLink(t, choice, ctl.signal);
  } catch (err) {
    if (tab) tab.close();
    toast(errorMessage(errCode(err, 'resolve_failed')));
    return false;
  }
  const name = fileNameOf(file, label);
  if (!folder) { handToBrowser(tab, file, name, label); return true; }
  toast(tr('Enregistrement dans « {name} » · {label}', { name: folder.name, label }), { ms: 3500 });
  try {
    const saved = await writeToFolder(folder, name, file.url, {
      signal: ctl.signal,
      onProgress: (done, total) => onProgress(total ? Math.min(99, Math.floor((done / total) * 100)) + ' %' : tr('{v} Mo', { v: Math.round(done / 1048576) })),
    });
    toast(tr('Enregistré dans « {name} » : {name2}', { name: folder.name, name2: saved.name }), { ms: 5000 });
    return true;
  } catch (err) {
    if (err instanceof CorsBlockedError) {
      // L'hébergeur interdit la lecture par la page (AllDebrid) : seul le navigateur peut l'enregistrer, dans son propre dossier.
      toast(tr('L’hébergeur de ce fichier interdit l’écriture directe dans ton dossier : il passe par les téléchargements du navigateur.'), { ms: 6000 });
      handToBrowser(null, file, name, label);
      return true;
    }
    toast(errorMessage(errCode(err, 'network')));
    return false;
  } finally {
    onProgress(null);
  }
}

/**
 * Saison « Sur cet appareil » : dans le dossier choisi, un épisode après l'autre. Sans dossier, le navigateur bloquerait les onglets
 * ouverts en série : on propose de choisir un dossier ou de télécharger épisode par épisode.
 */
export async function saveSeasonToDevice(plan: { entries: { target: DownloadTarget; choice: SourceChoice }[] }, onProgress: Progress = () => undefined): Promise<void> {
  const folder = await writableFolder();
  if (!folder) {
    toast(folderPickerSupported()
      ? tr('Pour une saison entière, choisis d’abord un dossier dans Téléchargements, ou télécharge les épisodes un par un.')
      : tr('Ton navigateur ne peut pas enregistrer une saison d’un coup : télécharge les épisodes un par un.'), { ms: 6000 });
    return;
  }
  const n = plan.entries.length;
  let saved = 0;
  let blocked = 0;
  toast(tr('Enregistrement de {n}{v} dans « {name} »', { n, v: (n > 1 ? ' ' + tr('épisodes') : ' ' + tr('épisode')), name: folder.name }), { ms: 3500 });
  try {
    for (let i = 0; i < n; i++) {
      const { target, choice } = plan.entries[i];
      const label = (target.name || 'titre') + ' S' + target.season + ' É' + target.episode;
      onProgress((i + 1) + ' / ' + n);
      try {
        const ctl = new AbortController();
        const file = await resolveDeviceLink(target, choice, ctl.signal);
        await writeToFolder(folder, fileNameOf(file, label), file.url, { signal: ctl.signal });
        saved++;
      } catch (err) {
        if (err instanceof CorsBlockedError) { blocked++; continue; }
        if (errCode(err, 'resolve_failed') === 'network') break; // plus de connexion : inutile d'enchaîner les échecs
      }
    }
  } finally {
    onProgress(null);
  }
  const failed = n - saved - blocked;
  toast(tr('{saved} / {n} épisodes enregistrés dans « {name} »', { saved, n, name: folder.name }) +
    (blocked ? ' ' + tr('· {blocked} refusés par leur hébergeur (à télécharger un par un)', { blocked }) : '') +
    (failed ? ' ' + tr('· {failed} en échec', { failed }) : ''), { ms: 8000 });
}
