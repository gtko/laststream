// Contrôles exécutés dans la page (page.evaluate) : ils détectent une page « sans style » ou à la mise en page cassée
// sans dépendre d'une capture de référence.

/**
 * Feuilles de style : chaque <link rel="stylesheet"> de l'app est chargé et contient des règles.
 * Renvoie la liste des feuilles en défaut.
 */
export function brokenStylesheets() {
  const out = [];
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    const href = link.href || '';
    if (!href.startsWith(location.origin)) continue;
    let rules = -1;
    try { rules = link.sheet ? link.sheet.cssRules.length : -1; } catch { rules = -1; }
    if (rules <= 0) out.push(href.replace(location.origin, ''));
  }
  return out;
}

/**
 * Classes CSS portées par un élément visible de `scope` et citées par AUCUNE règle des feuilles chargées. Une carte ou
 * un bloc dont le CSS n'est pas chargé (ou dont les classes ont été renommées) apparaît ici, même si la page « tient ».
 * Les classes purement fonctionnelles (crochets JS) sont gelées dans baselines.json (visual-unstyled-classes).
 */
export function unstyledClasses(scopeSelector) {
  const known = new Set();
  const visit = (rules) => {
    for (const r of rules) {
      if (r.selectorText) for (const m of r.selectorText.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) known.add(m[1]);
      if (r.cssRules) visit(r.cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    try { visit(sheet.cssRules); } catch { /* feuille d'une autre origine */ }
  }
  const scope = document.querySelector(scopeSelector) || document.body;
  const out = new Set();
  for (const el of scope.querySelectorAll('[class]')) {
    if (el.closest('svg') || !el.getClientRects().length) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none') continue;
    for (const c of el.classList) if (!known.has(c)) out.add(c);
  }
  return [...out].sort();
}

/** Débordement horizontal de la page (mise en page cassée sur mobile, bloc trop large). */
export function horizontalOverflow() {
  const doc = document.documentElement;
  const over = doc.scrollWidth - doc.clientWidth;
  if (over <= 1) return null;
  // Élément le plus large responsable, pour le message.
  let worst = null;
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.right > doc.clientWidth + 1 && r.width > 0 && getComputedStyle(el).position !== 'fixed') {
      if (!worst || r.right > worst.right) worst = { right: Math.round(r.right), tag: el.tagName.toLowerCase(), cls: String(el.className || '').slice(0, 60) };
    }
  }
  return { over, worst };
}

/** Attend que les images visibles, les polices et deux images d'animation soient prêtes. */
export async function settle() {
  const imgs = [...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight * 2);
  const all = Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
  await Promise.race([all, new Promise((r) => setTimeout(r, 6000))]);
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}

/**
 * Défauts de mise en page mesurés sur les boîtes affichées (dans `scopeSelector`, partie visible seulement) :
 *  - `chevauchement` : deux éléments cliquables distincts (ni l'un dans l'autre) qui se recouvrent ;
 *  - `boutons collés` : deux éléments cliquables voisins à moins de 4 px l'un de l'autre (marge perdue) ;
 *  - `textes collés` : deux libellés frères sur la même ligne sans aucun espace (« LaststreamMaison ») ;
 *  - `texte coupé` : texte qui déborde de sa boîte masquée sans points de suspension.
 * Chaque défaut est nommé par les classes des éléments, pour être gelé (baselines.json) puis corrigé.
 */
export function layoutIssues(scopeSelector) {
  const scope = document.querySelector(scopeSelector) || document.body;
  const vw = innerWidth;
  const vh = innerHeight;
  const name = (el) => el.tagName.toLowerCase() + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.right <= 0 || r.top >= vh || r.left >= vw) return null;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.opacity === '0' || el.closest('[inert],[aria-hidden="true"]')) return null;
    // Réellement au premier plan à son centre (pas masqué par un défilement horizontal ou une couche du dessus).
    const x = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
    const top = document.elementFromPoint(x, y);
    return top && (top === el || el.contains(top) || top.contains(el)) ? r : null;
  };
  const out = new Set();
  const CLICKABLE = 'a[href],button,input:not([type="hidden"]),select,textarea,[role="button"],[role="tab"],[role="link"]';
  // Élément choisi (focus) : agrandi exprès en TV (scale) et posé au-dessus de ses voisins, jamais « collé ».
  const chosen = document.activeElement;
  const isChosen = (el) => chosen && chosen !== document.body && (el === chosen || el.contains(chosen) || chosen.contains(el));
  const items = [...scope.querySelectorAll(CLICKABLE)].filter((el) => !isChosen(el)).map((el) => ({ el, r: shown(el) })).filter((x) => x.r);
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]; const b = items[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const ix = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const iy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      const pair = [name(a.el), name(b.el)].sort().join(' / ');
      if (ix > 2 && iy > 2) { out.add(`chevauchement : ${pair}`); continue; }
      // Même rangée (recouvrement vertical franc) et écart horizontal sous 4 px, ou même colonne et écart vertical sous 4 px.
      const sameRow = iy > Math.min(a.r.height, b.r.height) * 0.5 && ix > -4 && ix <= 2;
      const sameCol = ix > Math.min(a.r.width, b.r.width) * 0.5 && iy > -4 && iy <= 2;
      const grouped = a.el.closest('[role="tablist"],[role="radiogroup"],[role="toolbar"],[role="group"]') && a.el.parentElement === b.el.parentElement;
      if ((sameRow || sameCol) && !grouped) out.add(`boutons collés : ${pair}`);
    }
  }
  for (const parent of scope.querySelectorAll('*')) {
    const kids = [...parent.childNodes];
    for (let k = 1; k < kids.length; k++) {
      const p = kids[k - 1]; const n = kids[k];
      if (p.nodeType !== 1 || n.nodeType !== 1 || !p.textContent.trim() || !n.textContent.trim()) continue;
      // Signature de la panne : libellés en ligne (inline), sans séparateur dessiné par ::before / ::after.
      if (!/^inline/.test(getComputedStyle(p).display) || !/^inline/.test(getComputedStyle(n).display)) continue;
      const deco = (el, pseudo) => !/^(none|normal|""|)$/.test(getComputedStyle(el, pseudo).content);
      if (deco(p, '::after') || deco(n, '::before')) continue;
      const pr = shown(p); const nr = shown(n);
      if (!pr || !nr) continue;
      if (Math.abs(pr.top - nr.top) < 4 && nr.left - pr.right >= 0 && nr.left - pr.right < 1 && /\S$/.test(p.textContent) && /^\S/.test(n.textContent)) {
        out.add(`textes collés : ${name(p)} + ${name(n)}`);
      }
    }
  }
  for (const el of scope.querySelectorAll('*')) {
    if (![...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
    const s = getComputedStyle(el);
    if (s.overflowX === 'visible' || s.textOverflow === 'ellipsis' || s.whiteSpace !== 'nowrap') continue;
    if (el.scrollWidth > el.clientWidth + 1 && shown(el)) out.add(`texte coupé : ${name(el)}`);
  }
  return [...out].sort();
}

/**
 * Focus rogné ou collé (règle de gregoire, 2026-12-12 : « le focus qui crop », « le bouton focalisé collé à l'image »).
 * L'anneau de l'élément choisi (contour `outline`, ou ombre pleine `0 0 0 Npx`, sur lui ou sur un enfant comme l'affiche
 * d'une carte), avec l'agrandissement du focus (`scale`), doit :
 *  - être ENTIER dès que l'élément l'est : un ancêtre qui coupe (overflow autre que visible : rangée qui défile, panneau,
 *    boîte qui se déplie…) doit lui laisser la place (jeton CSS --ring-room) ;
 *  - ne toucher aucun voisin (texte, image, autre commande) qu'il ne touchait pas au repos : au moins MIN_GAP px d'air.
 * Un élément à moitié sorti de sa rangée n'est pas jugé (le défilement le ramènera) ; c'est pourquoi chaque zone qui
 * défile est contrôlée deux fois : au début, puis poussée au bout.
 *
 * Fonction autonome (sérialisée par page.evaluate) : `{ scope }` donne le focus à chaque élément focalisable de `scope`
 * (sans défiler, transitions coupées) ; `{ active: true }` juge seulement l'élément qui a le focus (parcours
 * télécommande, après le glissement). Le mode clavier doit être actif (une vraie touche avant l'appel).
 */
export function focusRingIssues(opts = {}) {
  const TOL = 0.75;
  const MIN_GAP = 2;
  const name = (el) => el.tagName.toLowerCase() + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
  const px = (v) => parseFloat(v) || 0;
  const inflate = (r, g) => ({ left: r.left - g, right: r.right + g, top: r.top - g, bottom: r.bottom + g });
  const union = (a, b) => ({ left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) });
  const gap = (a, b) => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
  // Débord de l'anneau autour de la boîte de `el` (px, avant agrandissement) ; null s'il n'y a pas d'anneau.
  const ringOf = (el) => {
    const s = getComputedStyle(el);
    let out = null;
    if (s.outlineStyle !== 'none' && px(s.outlineWidth) > 0) out = px(s.outlineWidth) + px(s.outlineOffset);
    if (!/inset/.test(s.boxShadow)) {
      for (const m of s.boxShadow.matchAll(/(-?[\d.]+)px (-?[\d.]+)px ([\d.]+)px (-?[\d.]+)px/g)) {
        if (+m[1] === 0 && +m[2] === 0 && +m[3] === 0 && +m[4] > 0) out = Math.max(out ?? -Infinity, +m[4]);
      }
    }
    return out;
  };
  // Ancêtres qui coupent : boîte intérieure (sans barre de défilement), par axe.
  const clippers = (el) => {
    const out = [];
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      const cx = s.overflowX !== 'visible';
      const cy = s.overflowY !== 'visible';
      if (cx || cy) {
        const r = p.getBoundingClientRect();
        const sx = r.width / (p.offsetWidth || r.width || 1);
        const sy = r.height / (p.offsetHeight || r.height || 1);
        const left = r.left + p.clientLeft * sx;
        const top = r.top + p.clientTop * sy;
        // Côté vers lequel la zone peut encore défiler : le focus y fera défiler (scroll-padding), l'anneau n'y est pas jugé.
        const more = { left: p.scrollLeft > 0.5, right: p.scrollLeft + p.clientWidth < p.scrollWidth - 0.5, top: p.scrollTop > 0.5, bottom: p.scrollTop + p.clientHeight < p.scrollHeight - 0.5 };
        out.push({ el: p, cx, cy, more, left, top, right: left + p.clientWidth * sx, bottom: top + p.clientHeight * sy });
      }
      if (s.position === 'fixed') break;
    }
    return out;
  };
  // Boîte au repos : sans le transform de l'élément (retiré le temps de la mesure), pour dire « visible » et « voisin ».
  const baseBox = (el) => {
    const prev = el.style.getPropertyValue('transform');
    const prio = el.style.getPropertyPriority('transform');
    el.style.setProperty('transform', 'none', 'important');
    const r = el.getBoundingClientRect();
    if (prev) el.style.setProperty('transform', prev, prio);
    else el.style.removeProperty('transform');
    return r;
  };
  const visible = (el) => {
    if (el.closest('[inert],[aria-hidden="true"],[hidden]')) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.opacity !== '0';
  };
  // Couche fixe (barre, menu, fenêtre) qui contient l'élément, ou null pour la page.
  const pinnedLayer = (el) => {
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const pos = getComputedStyle(p).position;
      if (pos === 'fixed' || pos === 'sticky') return p;
    }
    return null;
  };
  // Voisins possibles : images, commandes et blocs de texte affichés.
  const NEIGHBOR = 'img, svg, video, a[href], button, input, select, textarea, [role="button"], [tabindex]';
  const neighbors = () => {
    const out = [];
    for (const n of document.body.querySelectorAll('*')) {
      if (n.closest('svg') && n.tagName.toLowerCase() !== 'svg') continue;
      const text = [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
      if (!text && !n.matches(NEIGHBOR)) continue;
      if (!visible(n)) continue;
      out.push({ el: n, r: n.getBoundingClientRect(), layer: pinnedLayer(n), sx: scrollX, sy: scrollY });
    }
    return out;
  };
  const issues = new Set();
  let near = null;
  const check = (el) => {
    if (!visible(el)) return;
    const rings = [];
    for (const n of [el, ...el.querySelectorAll('*')]) {
      const g = ringOf(n);
      if (g === null) continue;
      const r = n.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      rings.push(inflate(r, g * (r.width / (n.offsetWidth || r.width || 1))));
    }
    if (!rings.length) return;
    const base = baseBox(el);
    const clip = clippers(el);
    // L'élément est-il entier dans chaque ancêtre qui coupe ? Sinon, le défilement le ramènera : pas de verdict.
    for (const c of clip) {
      if (c.cx && (base.left < c.left - TOL || base.right > c.right + TOL)) return;
      if (c.cy && (base.top < c.top - TOL || base.bottom > c.bottom + TOL)) return;
    }
    for (const c of clip) {
      for (const g of rings) {
        const cut = [];
        if (c.cx && !c.more.left && g.left < c.left - TOL) cut.push(`gauche ${Math.round(c.left - g.left)} px`);
        if (c.cx && !c.more.right && g.right > c.right + TOL) cut.push(`droite ${Math.round(g.right - c.right)} px`);
        if (c.cy && !c.more.top && g.top < c.top - TOL) cut.push(`haut ${Math.round(c.top - g.top)} px`);
        if (c.cy && !c.more.bottom && g.bottom > c.bottom + TOL) cut.push(`bas ${Math.round(g.bottom - c.bottom)} px`);
        if (cut.length) { issues.add(`anneau de focus rogné : ${name(el)} coupé par ${name(c.el)} (${cut.join(', ')})`); return; }
      }
    }
    // Collé : l'élément choisi, agrandi, touche un voisin qu'il laissait respirer au repos ; ou son anneau recouvre un voisin.
    const now = el.getBoundingClientRect();
    const grows = now.width > base.width + 1 || now.height > base.height + 1 || now.top < base.top - 1;
    const shape = rings.reduce(union, now);
    const layer = pinnedLayer(el);
    for (const n0 of near ?? neighbors()) {
      if (n0.el === el || n0.el.contains(el) || el.contains(n0.el)) continue;
      if (n0.layer !== layer) continue; // barre ou menu fixe : sa place à l'écran dépend du défilement, pas de la mise en page
      // Page défilée depuis la mesure des voisins (en TV, le focus recentre la page malgré preventScroll) : on recale.
      const dx = n0.layer ? 0 : scrollX - n0.sx;
      const dy = n0.layer ? 0 : scrollY - n0.sy;
      const n = dx || dy ? { el: n0.el, r: { left: n0.r.left - dx, right: n0.r.right - dx, top: n0.r.top - dy, bottom: n0.r.bottom - dy } } : n0;
      if (gap(base, n.r) < MIN_GAP + TOL) continue;
      // Hors de la zone qui défile de l'élément (voisin masqué par la rangée) : sans objet.
      if (clip.some((c) => !c.el.contains(n.el) && c.el.contains(el) && (gap(c, n.r) > 0))) continue;
      const d = gap(shape, n.r);
      if (grows ? d < MIN_GAP : d < -TOL) issues.add(`focus collé à un voisin : ${name(el)} touche ${name(n.el)} (${d < 0 ? 'chevauche de ' + Math.round(-d) : 'à ' + Math.round(d)} px)`);
    }
  };

  if (opts.active) {
    const a = document.activeElement;
    if (a instanceof HTMLElement && a !== document.body) check(a);
    return [...issues];
  }
  const scope = document.querySelector(opts.scope || 'body') || document.body;
  const SEL = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
  const still = document.createElement('style');
  still.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}';
  document.head.append(still);
  const before = document.activeElement;
  const scrolls = [];
  try {
    const items = [...scope.querySelectorAll(SEL)].filter((el) => el instanceof HTMLElement && !el.closest('svg'));
    const pass = () => {
      near = neighbors();
      for (const el of items) { el.focus({ preventScroll: true }); if (document.activeElement === el) check(el); }
    };
    pass();
    // Deuxième passage : chaque zone qui défile poussée au bout (dernière affiche d'une rangée, bas d'un panneau).
    for (const el of scope.querySelectorAll('*')) {
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) {
        const s = getComputedStyle(el);
        if (!/auto|scroll|hidden/.test(s.overflowX + s.overflowY)) continue;
        scrolls.push([el, el.scrollLeft, el.scrollTop]);
        el.scrollLeft = el.scrollWidth;
        el.scrollTop = el.scrollHeight;
      }
    }
    if (scrolls.length) pass();
  } finally {
    for (const [el, l, t] of scrolls) { el.scrollLeft = l; el.scrollTop = t; }
    if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    still.remove();
  }
  return [...issues].sort();
}
