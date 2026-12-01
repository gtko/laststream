/*
 * « Qui est à l'écran ? » (LAST-1692) : calque posé sur la vidéo en pause. Il prend l'image affichée, cherche les visages
 * et les compare aux photos du casting (voir ../faces/match.ts) ; chaque acteur reconnu reçoit un cadre et une étiquette
 * (nom, rôle) qui mène à sa filmographie. Sans correspondance sûre, il propose le casting complet.
 * Chargé à la demande avec le lecteur ; le moteur de visages (../faces/recognize.ts, ~13 Mo) seulement au premier clic.
 */
import '../styles/player-who.css';
import { boxOnScreen, matchFaces, type CastPerson, type FaceMatch } from '../faces/match';
import { t as tr, tn } from '../i18n';

export interface WhoHandlers {
  /** Ouvrir la filmographie de l'acteur. */
  person(id: string): void;
  /** Ouvrir le casting complet (panneau Infos). */
  cast(): void;
  /** Le calque s'est fermé (reprise, saut, Échap, bouton). */
  closed(): void;
}

export interface WhoView { close(): void; readonly open: boolean }

let engineLoaded = false;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function openWho(root: HTMLElement, video: HTMLVideoElement, cast: CastPerson[], h: WhoHandlers): WhoView {
  const layer = el('div', 'lp-who');
  const faces = el('div', 'lp-who-faces');
  const bar = el('div', 'lp-who-bar');
  bar.setAttribute('role', 'status');
  bar.setAttribute('aria-live', 'polite');
  layer.append(faces, bar);
  root.append(layer);
  root.classList.add('is-who');
  const pauseScreen = root.querySelector<HTMLElement>('.lp-pause');
  if (pauseScreen) pauseScreen.hidden = true;

  let open = true;
  let matches: FaceMatch[] = [];
  let frameSize = { width: video.videoWidth, height: video.videoHeight };

  const close = () => {
    if (!open) return;
    open = false;
    video.removeEventListener('play', close);
    video.removeEventListener('seeking', close);
    ro.disconnect();
    layer.remove();
    root.classList.remove('is-who');
    h.closed();
  };
  video.addEventListener('play', close);
  video.addEventListener('seeking', close);

  function setBar(message: string, opts: { busy?: boolean; castButton?: boolean; note?: boolean } = {}) {
    bar.replaceChildren();
    bar.classList.toggle('is-busy', !!opts.busy);
    const msg = el('p', 'lp-who-msg', message);
    if (opts.busy) msg.prepend(el('span', 'lp-who-spin'));
    bar.append(msg);
    const row = el('div', 'lp-who-acts');
    if (opts.castButton) {
      const b = el('button', 'lp-who-btn', tr('Voir tout le casting'));
      b.type = 'button';
      b.addEventListener('click', () => { close(); h.cast(); });
      row.append(b);
    }
    const x = el('button', 'lp-who-btn is-ghost', tr('Fermer'));
    x.type = 'button';
    x.addEventListener('click', close);
    row.append(x);
    bar.append(row);
    if (opts.note) bar.append(el('p', 'lp-who-note', tr('Analyse faite sur ton appareil : l’image n’est ni envoyée ni gardée.')));
  }

  function place() {
    faces.replaceChildren();
    const rect = { width: video.clientWidth, height: video.clientHeight };
    const fit = getComputedStyle(video).objectFit || 'contain';
    for (const m of matches) {
      const b = boxOnScreen(m.box, frameSize, rect, fit);
      const box = el(m.person ? 'button' : 'div', 'lp-who-face' + (m.person ? '' : ' is-unknown'));
      box.style.left = video.offsetLeft + b.x + 'px';
      box.style.top = video.offsetTop + b.y + 'px';
      // Visage bas dans l'image : l'étiquette passe au-dessus du cadre pour rester visible.
      if (b.y + b.height > rect.height * 0.72) box.classList.add('is-above');
      box.style.width = b.width + 'px';
      box.style.height = b.height + 'px';
      if (m.person) {
        const p = m.person;
        const btn = box as HTMLButtonElement;
        btn.type = 'button';
        btn.setAttribute('aria-label', tr('{name}, voir sa filmographie', { name: p.name }));
        const tag = el('span', 'lp-who-tag');
        tag.append(el('b', '', p.name));
        if (p.role) tag.append(el('em', '', tr('dans le rôle de {role}', { role: p.role })));
        tag.append(el('span', 'lp-who-link', tr('Filmographie')));
        box.append(tag);
        btn.addEventListener('click', () => { close(); h.person(String(p.id)); });
      }
      faces.append(box);
    }
  }
  const ro = new ResizeObserver(() => { if (matches.length) place(); });
  ro.observe(video);

  void (async () => {
    setBar(engineLoaded ? tr('Je regarde qui est à l’écran…') : tr('Préparation de la reconnaissance (environ 13 Mo, la première fois seulement)…'), { busy: true });
    try {
      const rec = await import('../faces/recognize');
      // Image prise tout de suite : c'est celle que la personne regarde, même si l'analyse prend un moment.
      let frame: HTMLCanvasElement;
      try {
        frame = rec.grabFrame(video);
      } catch (e) {
        if (!open) return;
        if (e instanceof rec.FrameProtectedError) setBar(tr('Cette source ne permet pas d’analyser l’image.'), { castButton: true });
        else setBar(tr('Pas d’image à analyser pour l’instant.'), { castButton: true });
        return;
      }
      frameSize = { width: video.videoWidth, height: video.videoHeight };
      await rec.prepare();
      engineLoaded = true;
      if (!open) return;
      setBar(tr('Je regarde qui est à l’écran…'), { busy: true });
      const [found, refs] = await Promise.all([rec.facesIn(frame, frameSize.width), rec.castPrints(cast)]);
      if (!open) return;
      matches = matchFaces(found, refs);
      const named = matches.filter((m) => m.person).length;
      place();
      if (!found.length) setBar(tr('Aucun visage assez net sur cette image.'), { castButton: true, note: true });
      else if (!named) setBar(tr('Je ne reconnais personne du casting avec certitude.'), { castButton: true, note: true });
      else setBar(tn(named, '{n} acteur reconnu', '{n} acteurs reconnus'), { castButton: true, note: true });
    } catch (_) {
      // Modèles injoignables, WebGL refusé… : on ne laisse pas la personne sans réponse.
      if (open) setBar(tr('La reconnaissance n’est pas disponible ici.'), { castButton: true });
    }
  })();

  return { close, get open() { return open; } };
}
