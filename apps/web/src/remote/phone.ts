/* Téléphone télécommande (LAST-1690), côté téléphone : page légère ouverte par le QR code (#/telecommande/<id>.<clé>),
 * chargée à la place de l'application (boot.ts) : ni compte, ni accueil, ni lecteur. La clé du QR code (usage unique) est
 * échangée contre un jeton gardé sur ce téléphone, puis retirée de l'adresse. Les commandes partent par la WebSocket ; l'état
 * de lecture de l'écran revient par elle. Tous les textes venus de l'écran sont posés en textContent. */
import { CLOSE, PHONE_KEY, deviceName, phoneRoute, readPair, writePair, type StoredPair } from './link';
import { t } from '../i18n';
import '../styles/remote-phone.css';

interface Track { id: string; label: string; on: boolean }
interface PlayerState {
  title: string; sub: string; ready: boolean; paused: boolean; time: number; dur: number; vol: number; muted: boolean;
  audio: Track[]; subs: Track[]; canNext: boolean; canSkip: boolean;
}
type Command = Record<string, unknown> & { a: string };

const ICON = {
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>', left: '<path d="M15 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>',
  back: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/>', home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  play: '<path d="M7 4l13 8-13 8z" fill="currentColor"/>', pause: '<path d="M6.5 4.5h3.5v15H6.5zM14 4.5h3.5v15H14z" fill="currentColor" stroke="none"/>',
  rew: '<path d="M11 19l-7-7 7-7"/><path d="M20 19l-7-7 7-7"/>', fwd: '<path d="M13 5l7 7-7 7"/><path d="M4 5l7 7-7 7"/>',
  next: '<path d="M5 4l10 8-10 8z" fill="currentColor"/><path d="M18 4v16"/>', stop: '<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor"/>',
  vol: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 010 6"/>', mute: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l4 6M21 9l-4 6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
};
const svg = (name: keyof typeof ICON): string =>
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[name] + '</svg>';
const btn = (cmd: string, icon: keyof typeof ICON, label: string, cls = ''): string =>
  '<button type="button" class="rp-btn ' + cls + '" data-cmd="' + cmd + '" aria-label="' + label + '">' + svg(icon) + '</button>';

function pageHTML(): string {
  return '<main class="rp" aria-labelledby="rp-title">' +
    '<header class="rp-head"><h1 id="rp-title">' + t('Télécommande') + '</h1><span class="rp-pill" data-status></span></header>' +
    '<p class="rp-msg" data-msg hidden></p>' +
    '<div data-live hidden>' +
    '<section class="rp-now" data-now hidden aria-label="' + t('Lecture en cours') + '">' +
    '<p class="rp-now-t" data-now-title></p><p class="rp-now-s" data-now-sub></p>' +
    '<input class="rp-range" type="range" min="0" max="1" step="1" value="0" data-seek aria-label="' + t('Position') + '">' +
    '<div class="rp-times"><span data-time>0:00</span><span data-dur>0:00</span></div>' +
    '<div class="rp-row rp-transport">' + btn('rew', 'rew', t('Reculer de 10 secondes')) +
    '<button type="button" class="rp-btn rp-big" data-cmd="toggle" aria-label="' + t('Lecture ou pause') + '" data-toggle>' + svg('pause') + '</button>' +
    btn('fwd', 'fwd', t('Avancer de 10 secondes')) + '</div>' +
    '<div class="rp-row rp-extra"><button type="button" class="rp-chip" data-cmd="skip" data-skip hidden>' + t('Passer') + '</button>' +
    '<button type="button" class="rp-chip" data-cmd="next" data-next hidden>' + svg('next') + t('Épisode suivant') + '</button>' +
    '<button type="button" class="rp-chip" data-cmd="stop">' + svg('stop') + t('Arrêter') + '</button></div>' +
    '<div class="rp-tracks"><label>' + t('Audio') + '<select data-audio></select></label><label>' + t('Sous-titres') + '<select data-subs></select></label></div>' +
    '<div class="rp-vol"><button type="button" class="rp-btn rp-sm" data-mute aria-label="' + t('Couper le son') + '">' + svg('vol') + '</button>' +
    '<input class="rp-range" type="range" min="0" max="100" step="5" value="100" data-vol aria-label="' + t('Volume') + '"></div>' +
    '</section>' +
    '<section class="rp-pad" aria-label="' + t('Navigation') + '">' +
    '<div class="rp-dpad">' + btn('up', 'up', t('Haut'), 'rp-up') + btn('left', 'left', t('Gauche'), 'rp-left') +
    '<button type="button" class="rp-ok" data-cmd="ok">' + t('OK') + '</button>' + btn('right', 'right', t('Droite'), 'rp-right') + btn('down', 'down', t('Bas'), 'rp-down') + '</div>' +
    '<div class="rp-row">' + '<button type="button" class="rp-chip" data-cmd="back">' + svg('back') + t('Retour') + '</button>' +
    '<button type="button" class="rp-chip" data-cmd="home">' + svg('home') + t('Accueil') + '</button></div>' +
    '</section>' +
    '<form class="rp-search" data-search role="search"><span aria-hidden="true">' + svg('search') + '</span>' +
    '<input type="search" enterkeyhint="search" autocomplete="off" maxlength="200" placeholder="' + t('Rechercher sur l’écran…') + '" aria-label="' + t('Rechercher sur l’écran') + '" data-q></form>' +
    '</div></main>';
}

const fmt = (s: number): string => {
  const v = Math.max(0, Math.floor(s));
  const h = Math.floor(v / 3600);
  const m = Math.floor((v % 3600) / 60);
  const sec = String(v % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + sec : m + ':' + sec;
};

function mountPhone(): void {
  const route = phoneRoute(location.hash || '');
  document.title = t('Télécommande') + ' · Laststream';
  document.body.className = 'rp-body';
  // eslint-disable-next-line laststream/no-html-sink -- gabarit fixe, sans donnée externe (les textes de l'écran passent par textContent)
  document.body.innerHTML = pageHTML();
  const $ = <T extends Element = HTMLElement>(sel: string): T => document.querySelector(sel) as T;
  const statusEl = $('[data-status]');
  const msgEl = $('[data-msg]');
  const live = $('[data-live]');
  const seek = $<HTMLInputElement>('[data-seek]');
  const vol = $<HTMLInputElement>('[data-vol]');
  const audioSel = $<HTMLSelectElement>('[data-audio]');
  const subsSel = $<HTMLSelectElement>('[data-subs]');
  const q = $<HTMLInputElement>('[data-q]');

  const origin = location.origin;
  let pair: StoredPair | null = route ? readPair(PHONE_KEY) : null;
  if (pair && route && pair.id !== route.id) pair = null;
  let key = route ? route.key : null;
  let ws: WebSocket | null = null;
  let retryMs = 1500;
  let retryTimer = 0;
  let player: PlayerState | null = null;
  let receivedAt = 0;
  let dragging = false;

  const setStatus = (text: string, on: boolean): void => { statusEl.textContent = text; statusEl.classList.toggle('is-on', on); };
  const say = (text: string): void => { msgEl.textContent = text; msgEl.hidden = !text; };
  const stopWith = (text: string): void => { live.hidden = true; setStatus(t('Déconnecté'), false); say(text); };

  function send(c: Command): void {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ t: 'cmd', c }));
      try { navigator.vibrate?.(8); } catch (_) { /* vibreur absent */ }
    }
  }

  async function claim(): Promise<boolean> {
    if (!route || !key) return false;
    setStatus(t('Appairage…'), false);
    try {
      const res = await fetch(origin + '/remote/' + route.id + '/claim', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ k: key, name: deviceName(navigator.userAgent) ?? t('Navigateur') }),
      });
      key = null;
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        stopWith(body.error === 'too_many_remotes' ? t('Cet écran a déjà 4 télécommandes. Déconnecte-en une depuis l’écran, puis scanne à nouveau.')
          : t('Ce QR code a expiré ou a déjà servi. Scanne celui qui est affiché sur l’écran.'));
        return false;
      }
      const data = await res.json() as { rid: string; token: string };
      pair = { id: route.id, token: data.token, rid: data.rid };
      writePair(PHONE_KEY, pair);
      return true;
    } catch (_) {
      stopWith(t('Pas de connexion. Vérifie le réseau puis scanne à nouveau.'));
      return false;
    } finally {
      // La clé ne sert qu'une fois : elle sort de l'adresse (historique, partage de l'onglet).
      try { history.replaceState(null, '', location.pathname + location.search + '#/telecommande/' + route.id); } catch (_) { /* adresse inchangée */ }
    }
  }

  function connect(): void {
    clearTimeout(retryTimer);
    if (!pair || ws) return;
    setStatus(t('Connexion…'), false);
    const socket = new WebSocket(origin.replace(/^http/i, 'ws') + '/remote/' + pair.id + '/ws?t=' + encodeURIComponent(pair.token));
    ws = socket;
    socket.onmessage = (e) => { if (ws === socket) onMessage(String(e.data)); };
    socket.onclose = (e) => { if (ws === socket) void onClose(e.code); };
  }

  async function onClose(code: number): Promise<void> {
    ws = null;
    if (code === CLOSE.unauthorized || code === CLOSE.ended || code === CLOSE.revoked) {
      writePair(PHONE_KEY, null);
      pair = null;
      // Jeton périmé mais QR code tout frais dans l'adresse : nouvel appairage.
      if (key && (await claim())) { connect(); return; }
      stopWith(code === CLOSE.revoked ? t('L’écran a déconnecté ce téléphone. Scanne à nouveau le QR code pour le piloter.')
        : t('Appairage expiré. Sur l’écran, ouvre Réglages › Lecture › Télécommande et scanne le QR code.'));
      return;
    }
    if (code === CLOSE.replaced) {
      stopWith(t('La télécommande est ouverte dans un autre onglet.'));
      return;
    }
    setStatus(t('Reconnexion…'), false);
    retryTimer = window.setTimeout(connect, retryMs);
    retryMs = Math.min(20_000, retryMs * 2);
  }

  function onMessage(raw: string): void {
    let m: Record<string, unknown>;
    try { m = JSON.parse(raw); } catch (_) { return; }
    if (m.t === 'hello') {
      retryMs = 1500;
      say('');
      live.hidden = false;
      setScreen(m.screen === true);
      if (m.state && typeof m.state === 'object') applyState(m.state as Record<string, unknown>);
    } else if (m.t === 'screen') {
      setScreen(m.online === true);
    } else if (m.t === 'state' && m.s && typeof m.s === 'object') {
      setScreen(true);
      applyState(m.s as Record<string, unknown>);
    }
  }

  function setScreen(online: boolean): void {
    setStatus(online ? t('Écran connecté') : t('Écran hors ligne'), online);
    if (!online) { player = null; renderPlayer(); say(t('L’écran ne répond pas : vérifie que Laststream y est ouvert.')); } else say('');
  }

  const trackList = (v: unknown): Track[] => (Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string').slice(0, 60).map((x) => ({ id: x.id, label: String(x.label || '?'), on: !!x.on })) : []);

  function applyState(s: Record<string, unknown>): void {
    const p = s.player as Record<string, unknown> | null | undefined;
    player = p && typeof p === 'object' ? {
      title: String(p.title || ''), sub: String(p.sub || ''), ready: !!p.ready, paused: !!p.paused, time: Number(p.time) || 0, dur: Number(p.dur) || 0,
      vol: Math.min(1, Math.max(0, Number(p.vol ?? 1))), muted: !!p.muted, audio: trackList(p.audio), subs: trackList(p.subs), canNext: !!p.canNext, canSkip: !!p.canSkip,
    } : null;
    receivedAt = Date.now();
    renderPlayer();
  }

  function fillSelect(sel: HTMLSelectElement, tracks: Track[], none: string | null): void {
    const sig = JSON.stringify([tracks, none]);
    if (sel.dataset.sig !== sig) {
      sel.dataset.sig = sig;
      sel.replaceChildren();
      if (none !== null) sel.append(new Option(none, ''));
      for (const tr of tracks) sel.append(new Option(tr.label, tr.id));
    }
    const cur = tracks.find((x) => x.on);
    sel.value = cur ? cur.id : '';
    sel.disabled = tracks.length === 0;
    (sel.closest('label') as HTMLElement).hidden = tracks.length === 0 && none === null;
  }

  function position(): number {
    if (!player) return 0;
    const run = player.paused || !player.ready ? 0 : (Date.now() - receivedAt) / 1000;
    return Math.min(player.dur || Infinity, player.time + run);
  }

  function renderPlayer(): void {
    const now = $('[data-now]');
    now.hidden = !player;
    if (!player) return;
    $('[data-now-title]').textContent = player.title;
    $('[data-now-sub]').textContent = player.sub;
    const toggle = $('[data-toggle]');
    // eslint-disable-next-line laststream/no-html-sink -- icône fixe
    toggle.innerHTML = svg(player.paused ? 'play' : 'pause');
    toggle.setAttribute('aria-label', player.paused ? t('Lecture') : t('Pause'));
    ($('[data-skip]')).hidden = !player.canSkip;
    ($('[data-next]')).hidden = !player.canNext;
    seek.max = String(Math.max(1, player.dur));
    seek.disabled = !player.dur;
    $('[data-dur]').textContent = fmt(player.dur);
    tick();
    if (document.activeElement !== vol) vol.value = String(Math.round(player.vol * 100));
    const mute = $('[data-mute]');
    // eslint-disable-next-line laststream/no-html-sink -- icône fixe
    mute.innerHTML = svg(player.muted ? 'mute' : 'vol');
    mute.setAttribute('aria-pressed', String(player.muted));
    fillSelect(audioSel, player.audio, null);
    fillSelect(subsSel, player.subs, t('Aucun'));
  }

  function tick(): void {
    if (!player || dragging) return;
    const at = position();
    seek.value = String(Math.round(at));
    $('[data-time]').textContent = fmt(at);
  }
  window.setInterval(tick, 500);

  // Commandes
  const SIMPLE: Record<string, Command> = {
    up: { a: 'nav', d: 'up' }, down: { a: 'nav', d: 'down' }, left: { a: 'nav', d: 'left' }, right: { a: 'nav', d: 'right' },
    ok: { a: 'ok' }, back: { a: 'back' }, home: { a: 'home' }, toggle: { a: 'toggle' }, rew: { a: 'seek', by: -10 }, fwd: { a: 'seek', by: 10 },
    next: { a: 'next' }, skip: { a: 'skip' }, stop: { a: 'stop' },
  };
  document.body.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-cmd]') : null;
    if (b && SIMPLE[b.dataset.cmd || '']) send(SIMPLE[b.dataset.cmd || ''] as Command);
    if (e.target instanceof Element && e.target.closest('[data-mute]') && player) send({ a: 'mute', on: !player.muted });
  });
  seek.addEventListener('input', () => { dragging = true; $('[data-time]').textContent = fmt(Number(seek.value)); });
  seek.addEventListener('change', () => {
    dragging = false;
    send({ a: 'seekTo', t: Number(seek.value) });
    if (player) { player.time = Number(seek.value); receivedAt = Date.now(); }
  });
  let volTimer = 0;
  vol.addEventListener('input', () => {
    clearTimeout(volTimer);
    volTimer = window.setTimeout(() => send({ a: 'vol', v: Number(vol.value) / 100 }), 120);
  });
  audioSel.addEventListener('change', () => { if (audioSel.value) send({ a: 'audio', id: audioSel.value }); });
  subsSel.addEventListener('change', () => send({ a: 'sub', id: subsSel.value || null }));
  let qTimer = 0;
  q.addEventListener('input', () => {
    clearTimeout(qTimer);
    qTimer = window.setTimeout(() => send({ a: 'search', q: q.value }), 400);
  });
  $('[data-search]').addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(qTimer);
    send({ a: 'search', q: q.value });
    q.blur();
  });
  // Téléphone remis au premier plan : la connexion coupée en arrière-plan reprend tout de suite.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && pair && !ws) { retryMs = 1500; connect(); }
  });

  if (!route) { stopWith(t('Scanne le QR code affiché sur l’écran (Réglages › Lecture › Télécommande).')); return; }
  if (pair) {
    // Déjà appairé : la clé du QR code reste inutilisée (l'écran la remplacera) et sort de l'adresse.
    if (key) try { history.replaceState(null, '', location.pathname + location.search + '#/telecommande/' + route.id); } catch (_) { /* adresse inchangée */ }
    connect();
    return;
  }
  void claim().then((ok) => { if (ok) connect(); });
}

mountPhone();
