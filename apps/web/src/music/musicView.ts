/*
 * « C'est quoi cette musique ? » (LAST-1722) : panneau posé sur la vidéo en pause, à droite (celui des visages est à gauche).
 * Il écoute la scène, la compare aux extraits de la bande originale (scene.ts) et montre le morceau reconnu avec ses liens
 * d'écoute. Sinon : les indices des sous-titres (♪) et la bande originale entière, à parcourir. Clavier et télécommande :
 * haut / bas parcourent les boutons, OK valide, Retour ferme. Chargé au premier usage seulement.
 */
import '../styles/player-music.css';
import { t as tr, tn } from '../i18n';
import type { SceneResult, SoundtrackTrack } from './scene';

export interface MusicHandlers {
  /** Écoute et reconnaissance ; `progress` suit la préparation des extraits. */
  run(progress: (done: number, total: number) => void, signal: AbortSignal): Promise<SceneResult>;
  /** Répliques des sous-titres autour de la pause qui parlent de musique (♪, paroles). */
  hints(): string[];
  /** Titre du film ou de la série, pour les recherches quand la bande originale est introuvable. */
  title: string;
  /** Ouvre un lien hors de l'app (navigateur du système). */
  open(url: string): void;
  closed(): void;
}

export interface MusicView {
  close(): void;
  readonly open: boolean;
  key(e: KeyboardEvent): boolean;
}

const ICON_NOTE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function button(cls: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** Liens d'écoute d'un morceau : recherche Spotify et Deezer (simples adresses), Apple Music (lien du morceau). */
export function listenLinks(track: Pick<SoundtrackTrack, 'title' | 'artist' | 'url'>): { label: string; url: string }[] {
  const q = encodeURIComponent(`${track.artist} ${track.title}`.trim());
  return [
    { label: 'Spotify', url: `https://open.spotify.com/search/${q}` },
    { label: 'Deezer', url: `https://www.deezer.com/search/${q}` },
    { label: 'Apple Music', url: track.url || `https://music.apple.com/search?term=${q}` },
  ];
}

/** Position lisible dans l'extrait : « 0:12 ». */
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function openMusic(root: HTMLElement, h: MusicHandlers): MusicView {
  const layer = el('aside', 'lp-music');
  layer.setAttribute('aria-label', tr('C’est quoi cette musique ?'));
  const head = el('div', 'lp-music-head');
  const icon = el('span', 'lp-music-icon');
  // eslint-disable-next-line laststream/no-html-sink -- icône SVG statique interne
  icon.innerHTML = ICON_NOTE;
  head.append(icon, el('h2', 'lp-music-title', tr('C’est quoi cette musique ?')), button('lp-music-x', '×', () => close(true)));
  (head.lastChild as HTMLButtonElement).setAttribute('aria-label', tr('Fermer'));
  const status = el('div', 'lp-music-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const body = el('div', 'lp-music-body');
  layer.append(head, status, body);
  root.append(layer);
  root.classList.add('is-music');

  let isOpen = true;
  const abort = new AbortController();

  function setStatus(text: string, busy: boolean) {
    status.replaceChildren();
    if (busy) status.append(el('span', 'lp-music-spin'));
    status.append(el('p', 'lp-music-msg', text));
  }

  function links(track: Pick<SoundtrackTrack, 'title' | 'artist' | 'url'>, cls = 'lp-music-btn'): HTMLElement {
    const row = el('div', 'lp-music-links');
    for (const l of listenLinks(track)) row.append(button(cls, l.label, () => h.open(l.url)));
    return row;
  }

  function hintsBlock(): HTMLElement | null {
    const lines = h.hints();
    if (!lines.length) return null;
    const box = el('div', 'lp-music-hints');
    box.append(el('p', 'lp-music-label', tr('Dans les sous-titres')));
    for (const line of lines) box.append(el('p', 'lp-music-hint', line));
    return box;
  }

  function trackList(tracks: SoundtrackTrack[], album: string): HTMLElement {
    const box = el('div', 'lp-music-list');
    box.append(el('p', 'lp-music-label', album ? tr('Bande originale · {album}', { album }) : tr('Bande originale')));
    for (const t of tracks) {
      const row = el('details', 'lp-music-row');
      const sum = el('summary', 'lp-music-row-sum');
      sum.append(el('b', '', t.title), el('em', '', t.artist));
      row.append(sum, links(t, 'lp-music-btn is-small'));
      box.append(row);
    }
    return box;
  }

  function render(r: SceneResult) {
    body.replaceChildren();
    const { soundtrack, found } = r;
    const album = soundtrack.albums[0];
    if (found) {
      const t = soundtrack.tracks[found.track] as SoundtrackTrack;
      const art = soundtrack.albums[t.album]?.artwork;
      setStatus(tr('Reconnu à l’oreille'), false);
      const card = el('div', 'lp-music-card');
      if (art) { const img = el('img', 'lp-music-art'); img.src = art; img.alt = ''; card.append(img); }
      const txt = el('div', 'lp-music-card-txt');
      txt.append(el('p', 'lp-music-name', t.title), el('p', 'lp-music-artist', t.artist));
      const from = soundtrack.albums[t.album]?.name;
      if (from) txt.append(el('p', 'lp-music-from', from));
      card.append(txt);
      body.append(card, links(t, 'lp-music-btn is-accent'));
      body.append(el('p', 'lp-music-note', tr('Passage repéré à {at} dans l’extrait du morceau. Comparé sur l’appareil, rien n’est envoyé.', { at: clock(found.score.offset) })));
      if (soundtrack.tracks.length > 1) body.append(trackList(soundtrack.tracks.filter((x) => x !== t), album?.name || ''));
    } else if (soundtrack.tracks.length) {
      const why = r.listenError === 'codec' ? tr('Le son de ce fichier ne peut pas être lu ici.')
        : r.listenError ? tr('Je n’arrive pas à écouter cette scène.')
          : tr('Je ne reconnais pas ce passage parmi {n} morceaux de la bande originale.', { n: soundtrack.tracks.length });
      setStatus(why, false);
      body.append(el('p', 'lp-music-note', tr('Je ne connais que 30 secondes de chaque morceau : si la scène passe un autre moment du morceau, cherche-le dans la liste.')));
      const hints = hintsBlock();
      if (hints) body.append(hints);
      body.append(trackList(soundtrack.tracks, album?.name || ''));
    } else {
      setStatus(tr('Pas de bande originale trouvée pour ce titre.'), false);
      const hints = hintsBlock();
      if (hints) body.append(hints);
      body.append(el('p', 'lp-music-label', tr('Chercher la bande originale')), links({ title: tr('bande originale'), artist: h.title, url: null }));
    }
    body.querySelector<HTMLElement>('button, summary')?.focus({ preventScroll: true });
  }

  setStatus(tr('J’écoute la scène…'), true);
  h.run((done, total) => {
    if (isOpen && total > 0 && done < total) setStatus(tn(total, 'Je compare à {n} morceau de la bande originale…', 'Je compare à {n} morceaux de la bande originale…') + ` ${Math.round((done / total) * 100)} %`, true);
  }, abort.signal).then((r) => { if (isOpen) render(r); }, () => {
    if (!isOpen) return;
    setStatus(tr('La bande originale n’est pas disponible pour le moment.'), false);
    const hints = hintsBlock();
    if (hints) body.append(hints);
  });

  function focusables(): HTMLElement[] {
    return [...layer.querySelectorAll<HTMLElement>('button, summary')].filter((x) => x.offsetParent !== null || x === document.activeElement);
  }

  function close(byUser: boolean) {
    if (!isOpen) return;
    isOpen = false;
    abort.abort();
    layer.remove();
    root.classList.remove('is-music');
    if (byUser) h.closed();
  }

  return {
    get open() { return isOpen; },
    close: () => close(false),
    key(e: KeyboardEvent) {
      if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack' || e.keyCode === 461) { close(true); return true; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return false;
      const list = focusables();
      if (!list.length) return false;
      const i = list.indexOf(document.activeElement as HTMLElement);
      const next = list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      next?.focus();
      next?.scrollIntoView({ block: 'nearest' });
      return true;
    },
  };
}

/** Répliques de sous-titres qui parlent de musique : notes (♪ ♫ #), ou mentions entre crochets / parenthèses. */
export function musicHints(cues: readonly { start: number; end: number; text: string }[], at: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const MUSIC = /[♪♫♬]|^\s*#|\[(?:[^\]]*\b(?:music|musique|song|chanson|playing|joue|plays|singing|chante)\b[^\]]*)\]|\((?:[^)]*\b(?:music|musique|song|chanson|playing|joue|plays|singing|chante)\b[^)]*)\)/i;
  for (const c of cues) {
    if (c.end < at - 45 || c.start > at + 15) continue;
    const text = c.text.replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
    if (!text || !MUSIC.test(text) || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out.slice(-6);
}
