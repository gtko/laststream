/* Sous-titres calés sur la voix (LAST-1729), branchés sur le calque du lecteur (web, Windows mpv avec sous-titres externes),
 * et sur le lecteur natif Android (piste externe choisie, dessinée par le natif : karaoke/nativeBridge.ts) :
 * 1. synchronisation automatique, une fois par sous-titre choisi (sauf calage mémorisé) : deux minutes de son décodées en
 *    avance suffisent, rien à lancer ;
 * 2. karaoké (réglage « Karaoké ») : moteur karaoke/engine.ts et dessin karaoke/view.ts.
 * Tout est chargé à la demande, au premier sous-titre affiché : rien dans le démarrage de l'app (budget de démarrage). */
import { createRangeFetch, parseDebridUrl } from '../sources/debrid/http';
import { t as tr } from '../i18n';
import { activeCue, parseSubtitles } from './subs';
import { nativeFetch } from './native';
import { RATE_CHOICES, syncTrusted, videoTimeOfCue } from './subsync';
import { allSubtitleTracks, saveSync } from './sessionTracks.js';
import { S, headingFor } from './sessionState.js';
import { getLangPrefs } from '../data/langPrefs';
import { getLocale } from '../i18n';

let mod = null;
let loading = false;
let rangeHttp = null;
/** { p, cues, reader, sync: 'running'|'done', engine, view } du sous-titre en cours. */
let cur = null;
/** Lecteur natif Android : { p, engine, url, reader, abort, ctl } de la piste externe choisie. */
let nat = null;
/** Pistes déjà synchronisées par le son pendant la session (une fois par piste, le réglage du lecteur prend le relais). */
const syncedUrls = new Set();
/** Moteurs natifs dont les évènements du karaoké sont déjà écoutés (l'émetteur ne retire pas d'écouteur). */
const boundEngines = new WeakSet();

const debridRange = (url) => (parseDebridUrl(url) ? (rangeHttp = rangeHttp || createRangeFetch()) : null);

/** Réseau mobile ou économie de données : pas de son téléchargé en plus (karaoké approché, pas de synchro). */
function meteredNetwork() {
  const c = navigator.connection;
  return !!c && (c.saveData === true || c.type === 'cellular');
}

/** Adresse du fichier lu (le lien d'origine si le moteur lit un flux HLS converti). */
function playedUrl(p) {
  const url = p.mediaUrl || '';
  const stream = p.view && p.view.stream;
  if (/\.m3u8(\?|$)/i.test(url) && stream && typeof stream.url === 'string') return stream.url;
  return url;
}

function subTrack(p) {
  return allSubtitleTracks().find((x) => x.id === p.subs.selectedId) || null;
}

function stop() {
  if (!cur) return;
  cur.abort.abort();
  if (cur.unbind) cur.unbind();
  if (mod) mod.closeWordPopover();
  if (cur.engine) cur.engine.dispose();
  if (cur.view) cur.view.stop();
  const el = S.ui && S.ui.root && S.ui.root.querySelector('.lp-subs');
  if (el) el.classList.remove('is-karaoke');
  cur = null;
}

/** Son du fichier lu, ouvert une fois et partagé par la synchro et le karaoké ; rejet si aucun son exploitable. */
function readerOf(c) {
  if (!c.reader) {
    const url = playedUrl(c.p);
    c.reader = (async () => {
      if (!/^https?:/i.test(url) || meteredNetwork()) throw new Error('karaoke_no_audio');
      const fetchFn = debridRange(url) || ((u, init) => fetch(u, init));
      const t = c.lang ? null : subTrack(c.p);
      return mod.openAudio(mod.directFetchRange(url, fetchFn), c.lang || (t && t.lang) || '', c.abort.signal);
    })();
    c.reader.catch(() => undefined);
  }
  return c.reader;
}

/**
 * Synchro automatique : appliquée si le résultat est net et diffère d'au moins 0,6 s du calage en cours (`force` : bouton
 * du panneau, appliquée dès qu'elle est nette). Renvoie 'applied', 'same', 'unsure' ou 'no-audio'.
 */
async function autoSync(c, now, force = false) {
  const p = c.p;
  const s = p.subs;
  try {
    const reader = await readerOf(c);
    const res = await mod.syncFromAudio(reader, s.cues, now, (t) => videoTimeOfCue(t, s.offset + s.shift, s.rate), c.abort.signal);
    if (cur !== c && !force) return 'unsure';
    if (!syncTrusted(res)) return 'unsure';
    const offset = Math.round((res.offset - s.shift) * 10) / 10;
    if (Math.abs(offset - s.offset) < (force ? 0.1 : 0.6) && Math.abs(res.rate - s.rate) < 1e-4) return 'same';
    const before = { offset: s.offset, rate: s.rate, rateId: s.rateId };
    s.offset = offset;
    s.rate = res.rate;
    s.rateId = (RATE_CHOICES.find((r) => Math.abs(r.ratio - res.rate) < 1e-4) || RATE_CHOICES[0]).id;
    saveSync();
    const sign = offset > 0 ? '+' : '';
    s.sync = { state: 'idle', message: tr('Calé automatiquement sur les voix : {sign}{v} s{v2}.', { sign, v: offset.toFixed(1).replace('.', ','), v2: res.rate !== 1 ? ' ' + tr('et vitesse corrigée') : '' }) };
    S.ui.toast(tr('Sous-titres recalés sur les voix ({sign}{v} s)', { sign, v: offset.toFixed(1).replace('.', ',') }), 6000, {
      label: tr('Annuler'),
      run: () => { Object.assign(s, before); saveSync(); S.ui.refreshPanel(); },
    });
    S.ui.refreshPanel();
    return 'applied';
  } catch (_) {
    return 'no-audio'; // pas de son exploitable : sous-titres laissés tels quels
  }
}

/**
 * Bouton « Synchroniser automatiquement » : par le son décodé en avance (sans lancer la lecture) ; 'no-audio' si le fichier
 * ne s'y prête pas (l'appelant passe alors à l'écoute de la lecture).
 */
export async function audioSyncNow(p) {
  const s = p.subs;
  if (!s.cues.length || meteredNetwork()) return 'no-audio';
  if (!mod) mod = await import('../karaoke/index');
  const c = cur && cur.p === p && cur.cues === s.cues ? cur : { p, cues: s.cues, reader: null, abort: new AbortController() };
  const r = await autoSync(c, p.engine.state().time, true);
  if (c !== cur && c.reader) c.reader.then((x) => x.close(), () => undefined);
  return r;
}

/** Couleur de chaque mot de la réplique `i` (un personnage, une couleur), null si le réglage est coupé. */
function speakerColors(c, i) {
  if (c.p.subs.style.speakers === 'off') return null;
  if (!c.slots) c.slots = mod.speakerSlots(c.cues.map((x) => x.text));
  const sl = c.slots[i];
  return sl ? Array.from(sl, (k) => mod.SPEAKER_COLORS[k]) : null;
}

function startKaraoke(c) {
  const p = c.p;
  const s = p.subs;
  const cues = c.cues;
  const engine = mod.createKaraoke({
    cues,
    toVideo: (t) => videoTimeOfCue(t, s.offset + s.shift, s.rate),
    openAudio: () => readerOf(c),
    onChange: () => cur && cur.view && cur.view.wake(),
  });
  const view = mod.createKaraokeView({
    line: () => {
      const el = S.ui.root.querySelector('.lp-subs');
      if (!el) return null;
      return el.querySelector('.lp-sub-top') || el.querySelector(':scope > span');
    },
    current: () => {
      const c2 = activeCue(cues, p.engine.state().time, s.offset + s.shift, s.rate);
      if (!c2) return null;
      const index = cues.indexOf(c2);
      const times = engine.times(index);
      return times ? { index, times, colors: speakerColors(c, index) } : null;
    },
    time: () => p.engine.state().time,
    playing: () => { const x = p.engine.state(); return !x.paused && !x.buffering; },
    style: () => s.style.karaoke,
  });
  c.engine = engine;
  c.view = view;
  c.unbind = bindWordTap(c);
}

/** Texte d'un élément du sous-titre, espaces normalisées. */
const textOf = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '');

/**
 * Mot touché (karaoké affiché) : pause, puis bulle avec ses sens et « Ajouter au carnet » (LAST-1729). Écouteur posé en
 * capture sur le lecteur pour passer avant le clic qui met en pause / affiche les commandes.
 */
function bindWordTap(c) {
  const root = S.ui && S.ui.root;
  if (!root) return null;
  const onClick = (e) => {
    const w = e.target && e.target.closest && e.target.closest('.lp-subs.is-karaoke .kw');
    if (!w) return;
    e.preventDefault();
    e.stopPropagation();
    const p = c.p;
    const s = p.subs;
    try { p.engine.pause(); } catch (_) { /* ignoré */ }
    const host = w.closest('.lp-subs');
    const line = w.closest('.lp-sub-top') || w.parentElement;
    const cue = activeCue(c.cues, p.engine.state().time, s.offset + s.shift, s.rate);
    const toVideo = (t) => videoTimeOfCue(t, s.offset + s.shift, s.rate);
    const start = cue ? toVideo(cue.start) : p.engine.state().time;
    const end = cue ? toVideo(cue.end) : start + 3;
    const track = subTrack(p);
    const lp = getLangPrefs();
    mod.showWordPopover(root, w, {
      word: w.textContent || '',
      lang: mod.langKey(track && track.lang) || (lp.learn ? lp.learnLang : '') || 'en',
      ui: getLocale().slice(0, 2),
      sentence: textOf(line),
      sentenceTr: textOf(host && host.querySelector('.lp-sub-bot')),
      title: headingFor(p).filter(Boolean).join(' · '),
      mediaKey: (p.req && p.req.key) || '',
      time: start,
      clip: async () => {
        const reader = await readerOf(c);
        const a = Math.max(0, start - 0.3);
        const b = Math.min(a + 10, end + 0.4);
        const { data, rate } = await reader.read(a + reader.startTime, b + reader.startTime, c.abort.signal);
        return data.length ? mod.toInt16(mod.resample(data, rate)) : null;
      },
    });
  };
  root.addEventListener('click', onClick, true);
  return () => root.removeEventListener('click', onClick, true);
}

function stopNative() {
  if (!nat) return;
  nat.abort.abort();
  if (nat.ctl) nat.ctl.dispose();
  if (nat.reader) nat.reader.then((x) => x.close(), () => undefined);
  nat = null;
}

/** Texte d'une piste externe ; si la page ne peut pas la lire (CORS), demande au code natif. */
async function fetchText(url) {
  try {
    const r = await fetch(url);
    if (r.ok) return await r.text();
  } catch (_) { /* repli natif */ }
  const r = await nativeFetch(url, {}, 15000);
  return r.text();
}

function bindNative(e) {
  if (boundEngines.has(e)) return;
  boundEngines.add(e);
  e.on('karaokeWord', (d) => { if (nat && nat.engine === e && nat.ctl) nat.ctl.word(d); });
  e.on('karaokeAdd', (d) => { if (nat && nat.engine === e && nat.ctl) nat.ctl.add(d); });
}

/** Lecteur natif : karaoké de la piste externe choisie (le natif la dessine), après une synchro par le son. */
function nativeTick(p, st) {
  const e = p.engine;
  const track = p.subs.style.karaoke !== 'off' && typeof e.setKaraoke === 'function' ? (e.subs || []).find((x) => x.selected && x.url) : null;
  if (!track) { stopNative(); return; }
  const speakers = p.subs.style.speakers !== 'off';
  if (nat && (nat.p !== p || nat.engine !== e || nat.url !== track.url || nat.speakers !== speakers)) stopNative();
  if (!mod) {
    if (!loading) {
      loading = true;
      import('../karaoke/index').then((m) => { mod = m; }).catch(() => undefined).finally(() => { loading = false; });
    }
    return;
  }
  if (!nat) {
    bindNative(e);
    const n = { p, engine: e, url: track.url, lang: track.lang || '', reader: null, abort: new AbortController(), ctl: null, speakers, style: p.subs.style.karaoke };
    n.ctl = mod.createNativeKaraoke({
      url: track.url,
      lang: mod.langKey(track.lang) || 'en',
      loadCues: () => fetchText(track.url).then((text) => parseSubtitles(text, track.url)),
      openAudio: () => readerOf(n),
      sync: !syncedUrls.has(track.url) && !meteredNetwork(),
      send: (o) => e.setKaraoke(o),
      style: p.subs.style.karaoke,
      speakers,
      setDelay: (ms) => e.setSubtitleDelay(ms),
      wordInfo: (o) => e.karaokeWordInfo(o),
      ui: getLocale().slice(0, 2),
      title: headingFor(p).filter(Boolean).join(' · '),
      mediaKey: (p.req && p.req.key) || '',
    });
    syncedUrls.add(track.url);
    nat = n;
  }
  // Style changé dans le panneau : le lecteur natif le reçoit seul, sans renvoyer les répliques.
  if (nat.style !== p.subs.style.karaoke) { nat.style = p.subs.style.karaoke; e.setKaraoke({ url: track.url, style: nat.style }); }
  nat.ctl.update(st.time);
}

/** Appelé par la boucle d'interface (250 ms). */
export function karaokeTick(p, st) {
  if (p.engine.kind === 'native') { if (cur) stop(); nativeTick(p, st); return; }
  if (nat) stopNative();
  const s = p.subs;
  const usable = !s.native && s.cues.length > 0 && (p.engine.kind === 'html' || p.engine.kind === 'mpv');
  const wantKaraoke = usable && s.style.karaoke !== 'off';
  const track = usable ? subTrack(p) : null;
  const wantSync = usable && !s.syncSaved && !!track && track.origin === 'external';
  if (!wantKaraoke && !wantSync) { if (cur) stop(); return; }
  if (cur && (cur.p !== p || cur.cues !== s.cues)) stop();
  if (!mod) {
    if (!loading) {
      loading = true;
      import('../karaoke/index').then((m) => { mod = m; }).catch(() => undefined).finally(() => { loading = false; });
    }
    return;
  }
  if (!cur) {
    cur = { p, cues: s.cues, reader: null, abort: new AbortController(), sync: wantSync ? 'running' : 'done', engine: null, view: null, unbind: null };
    if (wantSync) {
      const c = cur;
      void autoSync(c, st.time).finally(() => { if (c === cur) c.sync = 'done'; });
    }
  }
  // Le karaoké attend la synchro : ses passages sont découpés d'après les heures des sous-titres.
  if (cur.sync !== 'done') return;
  if (!wantKaraoke) {
    if (cur.engine) { cur.engine.dispose(); cur.view.stop(); if (cur.unbind) cur.unbind(); mod.closeWordPopover(); cur.engine = null; cur.view = null; cur.unbind = null; }
    return;
  }
  if (!cur.engine) startKaraoke(cur);
  cur.engine.update(st.time);
  cur.view.wake();
}

/** Affichage rafraîchi hors de la boucle (saut en pause, style changé) : redessine les mots. */
export function karaokeNudge() {
  if (cur && cur.view) cur.view.wake();
}

/** Fin de session. */
export function stopKaraoke() {
  stop();
  stopNative();
}
