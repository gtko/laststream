/* Suivre un film, une série ou une personne (indépendant de la bibliothèque). */
import { runOnce, TOGGLE_COOLDOWN_MS } from './busy';
import { esc } from './util';
import { userStore, type FollowEntry } from '../data/userStore';
import { toast } from './dom';
import { ICON } from './icons';
import { registerCtxItems, state } from './state.js';
import { t as tr } from '../i18n';

/** Fiche ouverte (state.model, non déclaré dans state.js). */
interface WithModel { model?: { key: string; name: string; posterPath?: string } | null }
/** Cible du menu contextuel. */
interface CtxTarget { kind: string; id?: number | string; key: string; el: HTMLElement; model?: { key: string; cinemaSince?: unknown } }

/** Métadonnées d'une clé `movie:1` / `tv:2` / `person:3` : élément connu, fiche ouverte, ou attributs du bouton. */
function followMeta(key: string, btn: HTMLElement | null) {
  const [type, idStr] = key.split(':') as [FollowEntry['type'], string];
  const id = Number(idStr);
  if (type === 'person') {
    return { type, id, title: (btn && btn.dataset.fname) || '', poster: (btn && btn.dataset.fphoto) || '' };
  }
  const sm = (state as WithModel).model; const m = sm && sm.key === key ? sm : null;
  if (m) return { type, id, title: m.name, poster: m.posterPath || '' };
  const it = state.byKey.get(key);
  return { type, id, title: it ? it.name : '', poster: it ? it.posterPath || '' : '' };
}

/** Bouton « Suivre » : rond (icône) ou avec libellé selon la classe. */
export function followBtn(key: string, cls: string, extra?: string, offLabel?: string) {
  const on = userStore.isFollowing(key);
  const labelled = /(^|\s)btn(\s|$)/.test(cls);
  // Info-bulle pour l'icône seule : posée sur un bouton à libellé, elle cachait « Suivre » / « Suivi ».
  const tip = labelled ? '' : ' data-tip="' + (on ? tr('Suivi') : tr('Suivre')) + '"';
  return '<button type="button" class="' + cls + (on ? ' is-on' : '') + '" data-follow="' + key + '" aria-pressed="' + on + '"' + (extra || '') +
    (offLabel ? ' data-off-label="' + esc(offLabel) + '"' : '') + tip + ' aria-label="' + (on ? tr('Suivi (ne plus suivre)') : tr('Suivre')) + '">' + (on ? ICON.bellOn : ICON.bell) +
    (labelled ? '<span class="f-follow-label">' + (on ? tr('Suivi') : offLabel || tr('Suivre')) + '</span>' : '') + '</button>';
}

function refreshFollowUI() {
  document.querySelectorAll<HTMLElement>('[data-follow]').forEach((b) => {
    const on = userStore.isFollowing(b.dataset.follow as string);
    b.setAttribute('aria-pressed', String(on));
    b.classList.toggle('is-on', on);
    if (b.dataset.tip) b.dataset.tip = on ? tr('Suivi') : tr('Suivre');
    b.setAttribute('aria-label', on ? tr('Suivi (ne plus suivre)') : tr('Suivre'));
    const off = b.dataset.offLabel;
    const label = b.classList.contains('btn') || off ? '<span class="f-follow-label">' + (on ? tr('Suivi') : off || tr('Suivre')) + '</span>' : '';
    b.innerHTML = (on ? ICON.bellOn : ICON.bell) + label; // eslint-disable-line laststream/no-html-sink -- icônes fixes et libellés traduits
  });
}

/** Bascule le suivi : affichage immédiat, annulé si le serveur refuse. */
async function toggleFollow(key: string, btn: HTMLElement | null) {
  const meta = followMeta(key, btn);
  const on = !userStore.isFollowing(key);
  const pending = userStore.setFollow(meta, on);
  refreshFollowUI();
  toast(on ? (meta.type === 'person' ? tr('Tu suis {title}', { title: meta.title }) : tr('Suivi : tu seras prévenu des nouveautés')) : tr('Tu ne suis plus ce titre'));
  const ok = await pending;
  if (!ok) {
    refreshFollowUI();
    toast(tr('Enregistrement impossible : modification annulée'));
  }
  return ok;
}

document.addEventListener('click', (e) => {
  const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-follow]') : null;
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  runOnce('follow:' + b.dataset.follow, () => toggleFollow(b.dataset.follow as string, b), { el: b, cooldown: TOGGLE_COOLDOWN_MS });
}, true);

// Menu contextuel : titres et personnes.
registerCtxItems((t: CtxTarget) => {
  if (t.kind !== 'title' && t.kind !== 'show' && t.kind !== 'person' && t.kind !== 'fiche') return [];
  // Fiche au cinéma : « Me prévenir » est déjà le bouton principal.
  if (t.kind === 'fiche' && (!t.model || t.model.cinemaSince)) return [];
  const key = t.kind === 'person' ? 'person:' + t.id : t.kind === 'fiche' ? (t.model as { key: string }).key : t.key;
  const on = userStore.isFollowing(key);
  return [{ id: 'follow', label: on ? tr('Ne plus suivre') : tr('Suivre'), icon: on ? ICON.bellOn : ICON.bell, on, run: () => toggleFollow(key, t.el) }];
});
