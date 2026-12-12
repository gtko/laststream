/* Téléphone télécommande (LAST-1690), côté téléphone : page légère ouverte par le QR code (#/telecommande/<id>.<clé>),
 * chargée à la place de l'application (boot.ts) : ni compte, ni accueil, ni lecteur. La clé du QR code (usage unique) est
 * échangée contre un jeton gardé sur ce téléphone, puis retirée de l'adresse. Les commandes partent par la WebSocket ; l'état
 * de lecture de l'écran revient par elle. Tous les textes venus de l'écran sont posés en textContent. */
import { CLOSE, PHONE_KEY, deviceName, phoneRoute, readPair, writePair, type StoredPair } from './link';
import { pageHTML, renderPlayer, renderTime, showSheet, showTab, stepVolume, type PlayerState, type Tab, type Track } from './phoneView';
import { attachTouchpad } from './touchpad';
import { mountBrowse } from './phoneBrowse';
import { mountTyping } from './phoneType';
import { t } from '../i18n';
import '../styles/styles.css';
import '../styles/remote-phone.css';

type Command = Record<string, unknown> & { a: string };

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
  const root = document.body;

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
  let tab: Tab = 'pad';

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
      keepAwake();
      setScreen(m.screen === true);
      if (m.state && typeof m.state === 'object') applyState(m.state as Record<string, unknown>);
    } else if (m.t === 'screen') {
      setScreen(m.online === true);
    } else if (m.t === 'data' && m.d && typeof m.d === 'object') {
      browse.onData(m.d as Record<string, unknown>);
    } else if (m.t === 'state' && m.s && typeof m.s === 'object') {
      setScreen(true);
      applyState(m.s as Record<string, unknown>);
    }
  }

  function setScreen(online: boolean): void {
    setStatus(online ? t('Écran connecté') : t('Écran hors ligne'), online);
    if (!online) { player = null; renderAll(); say(t('L’écran ne répond pas : vérifie que Laststream y est ouvert.')); } else say('');
  }

  const trackList = (v: unknown): Track[] => (Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string').slice(0, 60).map((x) => ({ id: x.id, label: String(x.label || '?'), on: !!x.on })) : []);

  function applyState(s: Record<string, unknown>): void {
    const p = s.player as Record<string, unknown> | null | undefined;
    const wasPlaying = !!player;
    player = p && typeof p === 'object' ? {
      title: String(p.title || ''), sub: String(p.sub || ''), ready: !!p.ready, paused: !!p.paused, time: Number(p.time) || 0, dur: Number(p.dur) || 0,
      vol: Math.min(1, Math.max(0, Number(p.vol ?? 1))), muted: !!p.muted, audio: trackList(p.audio), subs: trackList(p.subs), canNext: !!p.canNext, canSkip: !!p.canSkip,
    } : null;
    receivedAt = Date.now();
    // Un film démarre sur l'écran : les commandes de lecture passent devant ; il s'arrête : retour au pavé.
    if (player && !wasPlaying && tab !== 'type') tab = 'play';
    // La TV demande un texte : l'onglet « Saisie » passe devant, puis le téléphone revient où il était.
    typing.apply(s.input);
    renderAll();
  }

  function renderAll(): void {
    tab = showTab(root, tab, !!player, typing.active());
    if (!player) { showSheetIf('tracks'); return; }
    renderPlayer(root, player);
    tick();
  }

  /** Ferme la feuille `name` si elle est ouverte (pistes alors que plus rien ne joue). */
  function showSheetIf(name: string): void {
    const open = root.querySelector<HTMLElement>('[data-sheet="' + name + '"]');
    if (open && !open.hidden) showSheet(root, null);
  }

  function position(): number {
    if (!player) return 0;
    const run = player.paused || !player.ready ? 0 : (Date.now() - receivedAt) / 1000;
    return Math.min(player.dur || Infinity, player.time + run);
  }

  function tick(): void {
    if (player) renderTime(root, position(), player.dur, dragging);
  }
  window.setInterval(tick, 500);

  // Commandes
  const SIMPLE: Record<string, Command> = {
    back: { a: 'back' }, home: { a: 'home' }, toggle: { a: 'toggle' }, rew: { a: 'seek', by: -10 }, fwd: { a: 'seek', by: 10 },
    next: { a: 'next' }, skip: { a: 'skip' }, stop: { a: 'stop' },
  };
  attachTouchpad($('[data-pad]'), (a) => send(a === 'ok' ? { a: 'ok' } : { a: 'nav', d: a }));

  function openSheet(name: string | null): void {
    if (name === null) browse.closed();
    showSheet(root, name);
  }
  let before: Tab = 'pad';
  const typing = mountTyping(root, send, (on) => {
    if (on) { if (tab !== 'type') before = tab; tab = 'type'; } else if (tab === 'type') tab = before;
  });
  const browse = mountBrowse(root, send, openSheet, (play) => { tab = play ? 'play' : 'pad'; renderAll(); });

  function setTab(next: Tab): void {
    tab = next;
    renderAll();
    if (tab === 'browse') browse.shown();
  }

  function onTrack(b: HTMLElement): void {
    const id = b.dataset.id || '';
    if (b.dataset.track === 'audio') send({ a: 'audio', id });
    else send({ a: 'sub', id: id || null });
    for (const o of b.parentElement?.children ?? []) o.setAttribute('aria-checked', String(o === b));
  }

  function onVolume(dir: number): void {
    if (!player) return;
    player.vol = stepVolume(player.muted ? 0 : player.vol, dir);
    player.muted = false;
    send({ a: 'vol', v: player.vol });
    renderPlayer(root, player);
  }

  const CLICKS: [string, (el: HTMLElement) => void][] = [
    ['[data-cmd]', (el) => { const c = SIMPLE[el.dataset.cmd || '']; if (c) send(c); }],
    ['[data-mute]', () => { if (player) send({ a: 'mute', on: !player.muted }); }],
    ['[data-vol-step]', (el) => onVolume(Number(el.dataset.volStep))],
    ['[data-track]', onTrack],
    ['[data-sheet-open]', (el) => openSheet(el.dataset.sheetOpen || '')],
    ['[data-sheet-close], [data-scrim]', () => openSheet(null)],
    ['[data-tab-go]', (el) => setTab(el.dataset.tabGo as Tab)],
    ['[data-tab]', (el) => setTab(el.dataset.tab as Tab)],
  ];
  root.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    for (const [sel, fn] of CLICKS) {
      const el = e.target.closest<HTMLElement>(sel);
      if (el) { fn(el); return; }
    }
  });
  seek.addEventListener('input', () => { dragging = true; tick(); });
  seek.addEventListener('change', () => {
    dragging = false;
    send({ a: 'seekTo', t: Number(seek.value) });
    if (player) { player.time = Number(seek.value); receivedAt = Date.now(); }
    tick();
  });
  // Écran du téléphone gardé allumé tant que la télécommande est ouverte (sinon il se verrouille entre deux appuis).
  let wake: { release(): Promise<void> } | null = null;
  const keepAwake = (): void => {
    const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (!wl || wake || document.visibilityState !== 'visible') return;
    wl.request('screen').then((w) => { wake = w; }, () => undefined);
  };
  // Téléphone remis au premier plan : la connexion coupée en arrière-plan reprend tout de suite (le verrou d'écran, lui,
  // est rendu par le navigateur dès que la page passe en arrière-plan).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') { wake = null; return; }
    if (ws) keepAwake();
    else if (pair) { retryMs = 1500; connect(); }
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
