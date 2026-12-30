export function stylesheetsLoaded() {
  return [...document.querySelectorAll('link[rel="stylesheet"]')].every((link) => !link.href.startsWith(location.origin) || link.sheet);
}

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

export function unstyledClasses(scopeSelector) {
  const known = new Set();
  const visit = (rules) => {
    for (const r of rules) {
      if (r.selectorText) for (const m of r.selectorText.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) known.add(m[1]);
      if (r.cssRules) visit(r.cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    try { visit(sheet.cssRules); } catch {}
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

export function horizontalOverflow() {
  const doc = document.documentElement;
  const over = doc.scrollWidth - doc.clientWidth;
  if (over <= 1) return null;
  let worst = null;
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.right > doc.clientWidth + 1 && r.width > 0 && getComputedStyle(el).position !== 'fixed') {
      if (!worst || r.right > worst.right) worst = { right: Math.round(r.right), tag: el.tagName.toLowerCase(), cls: String(el.className || '').slice(0, 60) };
    }
  }
  return { over, worst };
}

export async function settle() {
  const imgs = [...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight * 2);
  const all = Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
  await Promise.race([all, new Promise((r) => setTimeout(r, 6000))]);
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}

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
    const x = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1);
    const y = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
    const top = document.elementFromPoint(x, y);
    return top && (top === el || el.contains(top) || top.contains(el)) ? r : null;
  };
  const out = new Set();
  const CLICKABLE = 'a[href],button,input:not([type="hidden"]),select,textarea,[role="button"],[role="tab"],[role="link"]';
  const chosen = document.activeElement;
  const isChosen = (el) => chosen && chosen !== document.body && (el === chosen || el.contains(chosen) || chosen.contains(el));
  const items = [...scope.querySelectorAll(CLICKABLE)].filter((el) => !isChosen(el)).map((el) => ({ el, r: shown(el) })).filter((x) => x.r);
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]; const b = items[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (Boolean(a.el.closest('.tabbar')) !== Boolean(b.el.closest('.tabbar'))) continue;
      const ix = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const iy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      const pair = [name(a.el), name(b.el)].sort().join(' / ');
      if (ix > 2 && iy > 2) { out.add(`chevauchement : ${pair}`); continue; }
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

export function focusRingIssues(opts = {}) {
  const TOL = 0.75;
  const MIN_GAP = 2;
  const name = (el) => el.tagName.toLowerCase() + (el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : '');
  const px = (v) => parseFloat(v) || 0;
  const inflate = (r, g) => ({ left: r.left - g, right: r.right + g, top: r.top - g, bottom: r.bottom + g });
  const union = (a, b) => ({ left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) });
  const gap = (a, b) => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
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
        const more = { left: p.scrollLeft > 0.5, right: p.scrollLeft + p.clientWidth < p.scrollWidth - 0.5, top: p.scrollTop > 0.5, bottom: p.scrollTop + p.clientHeight < p.scrollHeight - 0.5 };
        out.push({ el: p, cx, cy, more, left, top, right: left + p.clientWidth * sx, bottom: top + p.clientHeight * sy });
      }
      if (s.position === 'fixed') break;
    }
    return out;
  };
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
  const pinnedLayer = (el) => {
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const pos = getComputedStyle(p).position;
      if (pos === 'fixed' || pos === 'sticky') return p;
    }
    return null;
  };
  const NEIGHBOR = 'img, svg, video, a[href], button, input, select, textarea, [role="button"], [tabindex]';
  const neighbors = () => {
    const out = [];
    for (const n of document.body.querySelectorAll('*')) {
      if (n.closest('svg') && n.tagName.toLowerCase() !== 'svg') continue;
      const text = [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
      if (!text && !n.matches(NEIGHBOR)) continue;
      if (!visible(n)) continue;
      out.push({ el: n, r: n.getBoundingClientRect(), layer: pinnedLayer(n) });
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
    const now = el.getBoundingClientRect();
    const grows = now.width > base.width + 1 || now.height > base.height + 1 || now.top < base.top - 1;
    const shape = rings.reduce(union, now);
    const layer = pinnedLayer(el);
    for (const n of near ?? neighbors()) {
      if (n.el === el || n.el.contains(el) || el.contains(n.el)) continue;
      if (n.layer !== layer) continue;
      if (gap(base, n.r) < MIN_GAP + TOL) continue;
      if (clip.some((c) => !c.el.contains(n.el) && c.el.contains(el) && (gap(c, n.r) > 0))) continue;
      let d = gap(shape, n.r);
      if (d < MIN_GAP) d = gap(shape, n.el.getBoundingClientRect());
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
