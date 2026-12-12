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
