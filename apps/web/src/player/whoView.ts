/*
 * « Qui est à l'écran ? » (LAST-1692) : calque posé sur la vidéo en pause. Il prend l'image affichée, cherche les visages
 * et les compare au casting du titre (voir ../faces/identify.ts). Chaque visage est entouré ; un panneau à gauche montre
 * le visage choisi : l'acteur reconnu (photo, personnage, filmographie), ou, s'il n'est pas sûr (maquillage, profil,
 * pénombre), les acteurs qui lui ressemblent le plus, à choisir. Tout se pilote aussi au clavier et à la télécommande :
 * gauche / droite changent de visage, haut / bas parcourent le panneau, OK valide, Retour ferme.
 * Chargé à la demande avec le lecteur ; le moteur de visages (../faces/recognize.ts, ~13 Mo) seulement au premier usage.
 */
import '../styles/player-who.css';
import { boxOnScreen, likeness, type Candidate, type CastPerson, type FaceMatch } from '../faces/match';
import { t as tr, tn } from '../i18n';

export interface WhoHandlers {
  /** Ouverture automatique (pause tenue) : sans visage ou sans image lisible, le calque se retire sans rien dire. */
  auto?: boolean;
  /** Autres photos d'un acteur, pour départager les visages incertains. */
  morePhotos?(person: CastPerson): Promise<string[]>;
  /** Ouvrir la filmographie de l'acteur. */
  person(id: string): void;
  /** Ouvrir le casting complet (panneau Infos). */
  cast(): void;
  /** Le calque s'est fermé ; `byUser` : fermé à la main (bouton, Retour), pas par la reprise de la lecture. */
  closed(byUser: boolean): void;
}

export interface WhoView {
  close(): void;
  readonly open: boolean;
  /** Touche reçue pendant que le calque est ouvert ; vrai si le calque l'a prise. */
  key(e: KeyboardEvent): boolean;
}

/** D'où vient l'image et où elle s'affiche : vidéo de la page, ou mpv sous la page (coque Windows). */
export interface WhoSource {
  /** Copie de l'image affichée, prise tout de suite. Peut lever FrameProtectedError (vidéo d'une autre origine sans CORS). */
  grab(): Promise<HTMLCanvasElement>;
  /** Zone où l'image est affichée (pixels CSS de la page) et son ajustement (`object-fit`). */
  surface(): { left: number; top: number; width: number; height: number; fit: string };
  /** Appelle `close` à la reprise ou à un saut ; renvoie de quoi se désabonner. */
  watch(close: () => void): () => void;
}

/** Source « vidéo de la page » : lecteur web. */
export function videoSource(video: HTMLVideoElement): WhoSource {
  return {
    grab: () => import('../faces/recognize').then((rec) => rec.grabFrame(video)),
    surface: () => ({ left: video.offsetLeft, top: video.offsetTop, width: video.clientWidth, height: video.clientHeight, fit: getComputedStyle(video).objectFit || 'contain' }),
    watch(close) {
      video.addEventListener('play', close);
      video.addEventListener('seeking', close);
      return () => { video.removeEventListener('play', close); video.removeEventListener('seeking', close); };
    },
  };
}

let engineLoaded = false;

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

function photo(person: CastPerson, cls: string): HTMLElement {
  if (!person.photo) return el('span', cls + ' is-empty', (person.name || '?').charAt(0));
  const img = el('img', cls);
  img.src = person.photo;
  img.alt = '';
  img.loading = 'lazy';
  return img;
}

/** Un visage affiché : l'acteur retenu (reconnu, ou choisi parmi les ressemblants) et ses ressemblants. */
interface Face { match: FaceMatch; person: CastPerson | null; chosen: boolean }

/** Score du nom affiché quand il est probable sans être sûr (null sinon) : montré à côté du nom. */
function likelyPct(f: Face): number | null {
  if (f.chosen || !f.person || !f.match.likely || f.person !== f.match.person) return null;
  const c = f.match.candidates.find((x) => x.person === f.person);
  return c ? c.likeness : likeness(f.match.distance);
}

export function openWho(root: HTMLElement, source: WhoSource, cast: CastPerson[] | Promise<CastPerson[]>, h: WhoHandlers): WhoView {
  const layer = el('div', 'lp-who');
  const faces = el('div', 'lp-who-faces');
  const side = el('aside', 'lp-who-side');
  side.setAttribute('aria-label', tr('Qui est à l’écran ?'));
  const status = el('div', 'lp-who-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const body = el('div', 'lp-who-body');
  const foot = el('div', 'lp-who-foot');
  side.append(status, body, foot);
  layer.append(faces, side);
  root.append(layer);
  root.classList.add('is-who');
  const pauseScreen = root.querySelector<HTMLElement>('.lp-pause');
  if (pauseScreen) pauseScreen.hidden = true;

  let open = true;
  let list: Face[] = [];
  let sel = 0;
  let frameSize = { width: 0, height: 0 };
  let boxes: HTMLButtonElement[] = [];

  const finish = (byUser: boolean) => {
    if (!open) return;
    open = false;
    unwatch();
    ro.disconnect();
    layer.remove();
    root.classList.remove('is-who');
    h.closed(byUser);
  };
  const unwatch = source.watch(() => finish(false));
  const close = () => finish(true);

  function setStatus(message: string, busy = false) {
    status.replaceChildren();
    status.classList.toggle('is-busy', busy);
    if (busy) status.append(el('span', 'lp-who-spin'));
    status.append(el('p', 'lp-who-msg', message));
  }

  function setFoot(note: boolean) {
    foot.replaceChildren(
      button('lp-who-btn', tr('Voir tout le casting'), () => { close(); h.cast(); }),
      button('lp-who-btn is-ghost', tr('Fermer'), close),
    );
    if (note) foot.append(el('p', 'lp-who-note', tr('Analyse faite sur ton appareil : l’image n’est ni envoyée ni gardée.')));
  }

  const roleText = (p: CastPerson) => (p.role ? tr('dans le rôle de {role}', { role: p.role }) : '');

  function candidateButton(f: Face, c: Candidate): HTMLButtonElement {
    const b = el('button', 'lp-who-cand');
    b.type = 'button';
    b.append(photo(c.person, 'lp-who-cand-img'));
    const txt = el('span', 'lp-who-cand-txt');
    txt.append(el('b', '', c.person.name));
    if (c.person.role) txt.append(el('em', '', c.person.role));
    b.append(txt, el('span', 'lp-who-pct', c.likeness + ' %'));
    b.setAttribute('aria-label', tr('{name}, {role}, ressemblance {pct} %', { name: c.person.name, role: c.person.role || '', pct: c.likeness }));
    b.addEventListener('click', () => {
      f.person = c.person;
      f.chosen = f.match.person !== c.person;
      render();
      focusSide();
    });
    return b;
  }

  /** Panneau du visage choisi. */
  function renderSide() {
    body.replaceChildren();
    const f = list[sel];
    if (!f) return;
    if (list.length > 1) {
      const nav = el('div', 'lp-who-nav');
      nav.append(
        button('lp-who-step', '‹', () => select(sel - 1)),
        el('span', '', tr('Visage {n} sur {total}', { n: sel + 1, total: list.length })),
        button('lp-who-step', '›', () => select(sel + 1)),
      );
      nav.querySelectorAll('button')[0].setAttribute('aria-label', tr('Visage précédent'));
      nav.querySelectorAll('button')[1].setAttribute('aria-label', tr('Visage suivant'));
      body.append(nav);
    }
    const others = f.match.candidates.filter((c) => c.person !== f.person);
    if (f.person) {
      const p = f.person;
      const card = el('div', 'lp-who-card');
      card.append(photo(p, 'lp-who-photo'));
      card.append(el('h3', 'lp-who-name', p.name));
      if (p.role) card.append(el('p', 'lp-who-role', roleText(p)));
      const c = f.match.candidates.find((x) => x.person === p);
      card.append(el('p', 'lp-who-conf', f.chosen ? tr('Choisi par toi') : tr('Ressemblance {pct} %', { pct: c ? c.likeness : likeness(f.match.distance) })));
      card.append(button('lp-who-btn is-accent', tr('Filmographie'), () => { close(); h.person(String(p.id)); }));
      body.append(card);
      if (others.length) {
        body.append(el('p', 'lp-who-sub', tr('Ce n’est pas la bonne personne ?')));
        const ul = el('div', 'lp-who-cands');
        for (const o of others) ul.append(candidateButton(f, o));
        body.append(ul);
      }
      return;
    }
    body.append(el('h3', 'lp-who-name', tr('Non identifié')));
    if (f.match.candidates.length) {
      body.append(el('p', 'lp-who-sub', tr('Pas de certitude (maquillage, profil, pénombre…). Les acteurs qui lui ressemblent le plus :')));
      const ul = el('div', 'lp-who-cands');
      for (const c of f.match.candidates) ul.append(candidateButton(f, c));
      body.append(ul);
    } else {
      body.append(el('p', 'lp-who-sub', tr('Personne du casting crédité ne lui ressemble : rôle non crédité, figurant, ou visage trop flou.')));
    }
  }

  /** Cadres sur la vidéo, à la taille et à la place de l'image affichée. */
  function place() {
    faces.replaceChildren();
    boxes = [];
    const area = source.surface();
    const rect = { width: area.width, height: area.height };
    list.forEach((f, i) => {
      const b = boxOnScreen(f.match.box, frameSize, rect, area.fit);
      const box = el('button', 'lp-who-face' + (f.person ? ' is-known' : ' is-unknown') + (i === sel ? ' is-sel' : ''));
      box.type = 'button';
      box.style.left = area.left + b.x + 'px';
      box.style.top = area.top + b.y + 'px';
      box.style.width = b.width + 'px';
      box.style.height = b.height + 'px';
      // Visage bas dans l'image : l'encart passe au-dessus du cadre pour rester visible.
      if (b.y + b.height > rect.height * 0.72) box.classList.add('is-above');
      const tag = el('span', 'lp-who-tag');
      const pct = likelyPct(f);
      const name = el('b', '', f.person ? f.person.name : tr('Non identifié'));
      if (pct !== null) name.append(el('span', 'lp-who-tag-pct', pct + ' %'));
      tag.append(name);
      if (f.person && f.person.role) tag.append(el('em', '', f.person.role));
      else if (!f.person && f.match.candidates[0]) tag.append(el('em', '', tr('{name} ? {pct} %', { name: f.match.candidates[0].person.name, pct: f.match.candidates[0].likeness })));
      box.append(tag);
      box.setAttribute('aria-label', f.person ? (pct !== null ? tr('{name} probablement ({pct} %), voir le détail', { name: f.person.name, pct }) : tr('{name}, voir le détail', { name: f.person.name })) : tr('Visage non identifié, voir qui lui ressemble'));
      box.setAttribute('aria-pressed', String(i === sel));
      box.addEventListener('click', () => select(i));
      faces.append(box);
      boxes.push(box);
    });
  }

  /** Le panneau va à gauche, sauf si le visage choisi serait caché dessous : il passe alors à droite. */
  function placeSide() {
    const box = boxes[sel];
    if (!box) { side.classList.remove('is-right'); return; }
    const left = box.offsetLeft;
    const width = side.offsetWidth || 320;
    side.classList.toggle('is-right', left < width + 32 && left + box.offsetWidth / 2 < root.clientWidth / 2);
  }

  function render() {
    place();
    renderSide();
    placeSide();
  }

  function select(i: number, focusFace = true) {
    if (!list.length) return;
    sel = (i + list.length) % list.length;
    render();
    if (focusFace) boxes[sel]?.focus({ preventScroll: true });
  }

  function focusables(): HTMLElement[] {
    // Les flèches gauche / droite changent déjà de visage : haut / bas parcourent les actions, sans les boutons ‹ ›.
    return [...side.querySelectorAll<HTMLElement>('button:not(.lp-who-step)')];
  }
  function focusSide() {
    const first = body.querySelector<HTMLElement>('.lp-who-btn, .lp-who-cand') || focusables()[0];
    first?.focus({ preventScroll: true });
  }

  const ro = new ResizeObserver(() => { if (list.length) { place(); placeSide(); } });
  ro.observe(root);

  function key(e: KeyboardEvent): boolean {
    if (!open) return false;
    if (e.key === 'Backspace' || e.key === 'BrowserBack' || e.key === 'GoBack') {
      const t = e.target as HTMLElement | null;
      if (t && t.closest('input, textarea')) return false;
      close();
      return true;
    }
    const inLayer = document.activeElement instanceof HTMLElement && layer.contains(document.activeElement);
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (list.length) select(sel + (e.key === 'ArrowLeft' ? -1 : 1));
      else focusables()[0]?.focus({ preventScroll: true });
      return true;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const items = focusables();
      if (!items.length) return true;
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = at < 0 ? (e.key === 'ArrowDown' ? 0 : items.length - 1) : (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next].focus({ preventScroll: true });
      return true;
    }
    if ((e.key === 'Enter' || e.key === 'OK') && !inLayer) {
      if (boxes[sel]) boxes[sel].focus({ preventScroll: true });
      else focusables()[0]?.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  setFoot(false);
  void (async () => {
    setStatus(engineLoaded ? tr('Je regarde qui est à l’écran…') : tr('Préparation de la reconnaissance (environ 13 Mo, la première fois seulement)…'), true);
    try {
      const rec = await import('../faces/recognize');
      // Image prise tout de suite : c'est celle que la personne regarde, même si l'analyse prend un moment.
      let frame: HTMLCanvasElement;
      try {
        frame = await source.grab();
      } catch (e) {
        if (!open) return;
        if (h.auto) { close(); return; }
        setStatus(e instanceof rec.FrameProtectedError ? tr('Cette source ne permet pas d’analyser l’image.') : tr('Pas d’image à analyser pour l’instant.'));
        return;
      }
      frameSize = { width: frame.width, height: frame.height };
      await rec.prepare();
      engineLoaded = true;
      if (!open) return;
      setStatus(tr('Je regarde qui est à l’écran…'), true);
      const { identify } = await import('../faces/identify');
      const people = await cast;
      if (!open) return;
      const { found, matches } = await identify(frame, people, {
        morePhotos: h.morePhotos,
        progress(step, done, total) {
          if (!open) return;
          if (step === 'cast' && total && done !== undefined && total > 12) setStatus(tr('Je compare au casting ({done} sur {total})…', { done, total }), true);
          else if (step === 'refine') setStatus(tr('Je vérifie avec d’autres photos…'), true);
        },
      });
      if (!open) return;
      if (!found.length) {
        if (h.auto) { close(); return; }
        setStatus(tr('Aucun visage assez net sur cette image.'));
        setFoot(true);
        return;
      }
      // Visages de gauche à droite ; le premier reconnu est choisi d’emblée.
      list = matches.map((m) => ({ match: m, person: m.person, chosen: false }));
      sel = Math.max(0, list.findIndex((f) => f.person));
      const named = list.filter((f) => f.person).length;
      setStatus(named ? tn(named, '{n} acteur reconnu', '{n} acteurs reconnus') + (named < list.length ? ' · ' + tn(list.length - named, '{n} visage incertain', '{n} visages incertains') : '')
        : tn(list.length, '{n} visage, pas de certitude', '{n} visages, pas de certitude'));
      setFoot(true);
      render();
      // Ouvert à la main (bouton, télécommande) : le visage choisi prend le focus. Ouverture automatique : on ne le vole pas.
      if (!h.auto || (document.activeElement && root.contains(document.activeElement))) boxes[sel]?.focus({ preventScroll: true });
    } catch (_) {
      // Modèles injoignables, WebGL refusé… : on ne laisse pas la personne sans réponse (sauf ouverture automatique).
      if (!open) return;
      if (h.auto) { close(); return; }
      setStatus(tr('La reconnaissance n’est pas disponible ici.'));
    }
  })();

  return { close, key, get open() { return open; } };
}
