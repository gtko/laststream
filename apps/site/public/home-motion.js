/* Accueil Laststream : scènes animées qui expliquent le produit (styles dans home.css, « Motion design »).
   Tout est dessiné ici : sans JavaScript, la page garde ses textes et ses captures. Avec « mouvement réduit », chaque
   scène montre une image fixe. Les textes viennent du HTML, donc des traductions (scripts/i18n-site.mjs). */
(function () {
  'use strict';

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var canObserve = 'IntersectionObserver' in window;
  var locale = document.documentElement.lang || 'fr';
  var lang = locale.split('-')[0].toLowerCase();
  var P = '/assets/wall/p/';
  var PLAY = '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l12.5-7.5z"/></svg>';
  var PAUSE = '<svg viewBox="0 0 24 24"><path d="M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z"/></svg>';

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function mix(a, b, t) { return a + (b - a) * t; }
  function ease(t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  /** Avancement adouci de u entre a et b (0 avant, 1 après). */
  function seg(u, a, b) { return ease(clamp((u - a) / (b - a), 0, 1)); }
  function add(parent, tag, cls, html) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (html) el.innerHTML = html;
    parent.appendChild(el);
    return el;
  }
  function pic(parent, src, cls) {
    var im = add(parent, 'img', cls);
    im.alt = ''; im.loading = 'lazy'; im.decoding = 'async'; im.src = src;
    return im;
  }
  function poster(parent, id, cls) { return pic(parent, P + id + '.webp', cls); }
  /** Appelle fn(visible) quand el entre dans l'écran ou en sort. */
  function watch(el, threshold, fn) {
    if (!canObserve) { fn(true); return; }
    new IntersectionObserver(function (en) { fn(en[en.length - 1].isIntersecting); }, { threshold: threshold }).observe(el);
  }

  /* ---------- Comment ça marche : un film suivi de l'extension au téléphone ---------- */
  (function () {
    var root = document.querySelector('[data-flow]');
    if (!root) return;
    var view = root.querySelector('.flow-view');
    var steps = root.querySelectorAll('.flow-steps li');
    var bars = root.querySelectorAll('.flow-bar i');
    var keys = document.querySelectorAll('[data-zap-ch]');
    var narrow = window.matchMedia('(max-width: 900px)');
    var GB = lang === 'fr' ? ' Go' : ' GB';
    var MINE = lang.toUpperCase();
    var OTHERS = ['EN', 'ES', 'FR'].filter(function (l) { return l !== MINE; });
    var SPEED = 48;
    // [langue, qualité, taille, débit nécessaire] dans l'ordre où les extensions répondent
    var ROWS = [[OTHERS[0], '1080p', 8.1, 9], [MINE, '1080p', 4.2, 5], [MINE, '4K', 24, 27], [OTHERS[1], '4K', 31, 35], [MINE, '4K', 58, 66], [MINE, '1080p', 12, 14]];
    // Rang de chaque ligne : à l'arrivée, puis triée par langue, par qualité, par taille
    var RANK = [[0, 4, 5, 5], [1, 0, 2, 3], [2, 1, 0, 1], [3, 5, 4, 4], [4, 2, 1, 0], [5, 3, 3, 2]];
    var BEST = 2;
    var W, H, k, sc, E, mode = null;

    function build() {
      mode = narrow.matches;
      W = mode ? 640 : 1000; H = mode ? 780 : 700;
      view.textContent = '';
      sc = add(view, 'div', 'sc');
      sc.style.width = W + 'px'; sc.style.height = H + 'px';
      var app = add(sc, 'div', 'sc-app');
      var win = add(app, 'div', 'sc-win');
      win.style.cssText = 'top:20px;width:' + W + 'px;height:' + (H - 40) + 'px';
      E = { app: app, win: win, back: pic(win, '/assets/wall/hero.webp') };

      // Extensions, fils et logo
      var cw = mode ? 190 : 250, ch = mode ? 84 : 96;
      var core = { x: mode ? 330 : 430, y: H / 2 - 75 };
      E.core = core;
      var ys = [.17, .5, .83].map(function (f) { return f * H; });
      var wires = ys.map(function (y) {
        var d = 'M' + cw + ' ' + y + 'C' + (cw + 90) + ' ' + y + ' ' + (core.x - 80) + ' ' + H / 2 + ' ' + core.x + ' ' + H / 2;
        return '<path class="w" d="' + d + '"/><path class="p" pathLength="100" d="' + d + '"/>';
      }).join('');
      E.wires = add(app, 'div', '', '<svg class="sc-wires" width="' + W + '" height="' + H + '">' + wires + '</svg>');
      var name = function (i, d) { return keys[i] ? keys[i].textContent.trim() : d; };
      var plug = '<svg viewBox="0 0 24 24"><path d="M9 4.5a2 2 0 0 1 4 0V6h4v4h1.5a2 2 0 0 1 0 4H17v5H5v-5h1.500a2 2 0 0 0 0-4H5V6h4z"/></svg>';
      E.ext = [name(2, 'Films'), name(3, 'Séries'), 'TV'].map(function (t, i) {
        var el = add(app, 'div', 'sc-ext', plug + '<span></span>');
        el.lastChild.textContent = t;
        el.style.width = cw + 'px'; el.style.height = ch + 'px';
        return { el: el, y: ys[i] - ch / 2, cw: cw };
      });

      // Affiches : en éventail à la sortie du logo, puis rangées dans l'accueil
      var cols = mode ? 4 : 5, pw = mode ? 134 : 168, gap = mode ? 16 : 22, top = mode ? 100 : 106, count = mode ? 12 : 10;
      var ph = pw * 1.5, left = (W - cols * pw - (cols - 1) * gap) / 2;
      E.posters = [1005, 1001, 2002, 1003, 2005, 1007, 2003, 1002, 2010, 1008, 1013, 1010].slice(0, count).map(function (id, i) {
        var el = poster(app, id, 'sc-poster');
        el.style.width = pw + 'px'; el.style.height = ph + 'px';
        var mid = (count - 1) / 2;
        return {
          el: el, main: id === 1001,
          fan: { x: W * (mode ? .84 : .82) - pw / 2 + (i - mid) * (mode ? 4 : 9), y: H / 2 - ph / 2 + (i - mid) * (mode ? 26 : 30), r: (i - mid) * 3.4, s: .78 },
          grid: { x: left + (i % cols) * (pw + gap), y: top + Math.floor(i / cols) * (ph + gap) }
        };
      });
      E.pw = pw; E.ph = ph;
      E.logo = pic(app, '/assets/logo.svg', 'sc-logo');

      // Sources
      E.rx = mode ? 28 : 340; E.rw = W - E.rx - (mode ? 28 : 36); E.ry = mode ? 136 : 130;
      E.rh = mode ? 84 : 72; E.rs = mode ? 100 : 86;
      E.rows = ROWS.map(function (r, i) {
        var size = r[2].toLocaleString(locale, { numberingSystem: 'latn' }) + GB;
        var el = add(app, 'div', 'sc-row', '<span>' + r[0] + '</span><span>' + r[1] + '</span><span>' + size + '</span><span>' + r[3] + ' Mb/s</span>');
        el.style.width = E.rw + 'px'; el.style.height = E.rh + 'px';
        return { el: el, cells: el.children, rank: RANK[i], heavy: r[3] > SPEED, best: i === BEST };
      });
      E.speed = add(app, 'div', 'sc-speed', '<i></i><span></span>');
      E.speed.style.cssText = 'width:' + (W - 36) + 'px;top:' + (mode ? 54 : 58) + 'px';

      // Lecteur, puis téléphone
      var ctl = function (t) { return '<div class="sc-ctl">' + t + '<div class="seek"></div></div>'; };
      E.play = add(app, 'div', 'sc-play');
      E.play.style.cssText = win.style.cssText;
      pic(E.play, '/assets/wall/hero.webp').style.objectPosition = '80% 50%';
      E.playCtl = add(E.play, 'div', '', ctl('<span></span>') );
      E.phone = add(sc, 'div', 'sc-phone sc-play');
      E.phone.style.cssText = 'width:' + (mode ? 280 : 262) + 'px;height:' + (mode ? 580 : 540) + 'px';
      var pi = pic(E.phone, '/assets/wall/hero.webp'); pi.style.objectPosition = '88% 50%';
      add(E.phone, 'div', '', ctl('<span>' + PAUSE + '</span>'));
      fit();
    }

    function fit() {
      k = Math.min(view.clientWidth / W, view.clientHeight / H) || .1;
      sc.style.transform = 'scale(' + k + ') translate(-50%,-50%)';
    }
    function put(el, x, y, s, r, o) {
      el.style.transform = 'translate(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px) rotate(' + r.toFixed(2) + 'deg) scale(' + s.toFixed(4) + ')';
      el.style.opacity = o.toFixed(3);
      el.style.visibility = o < .004 ? 'hidden' : 'visible';
    }

    /** Dessine la scène à l'instant u : 0 à 1 = premier chapitre, 4 à 5 = dernier. */
    function draw(u) {
      var home = seg(u, .82, 1.15), src = seg(u, 1.88, 2.2), go = seg(u, 3.62, 3.92), out = seg(u, 4.02, 4.45);
      var off = seg(u, .78, 1);

      E.ext.forEach(function (c, i) {
        var a = seg(u, -.62 + i * .1, -.25 + i * .1);
        put(c.el, mix(-70, 0, a) + off * 150, mix(c.y, H / 2 - 48, off), 1 - .5 * off, 0, a * (1 - off));
      });
      put(E.wires, 0, 0, 1, 0, seg(u, -.25, .05) * (1 - seg(u, .7, .9)));
      var li = seg(u, -.5, -.1);
      put(E.logo, mix(E.core.x, 28, home), mix(E.core.y, 44, home), mix(1, .24, home) * mix(.7, 1, li), 0, li * (1 - go));

      put(E.win, 0, 0, mix(.94, 1, home), 0, home);
      E.back.style.opacity = (src * .42).toFixed(3);

      E.posters.forEach(function (p, i) {
        var a = seg(u, .1 + i * .035, .42 + i * .035);
        var g = seg(u, .92 + i * .018, 1.28 + i * .018);
        var x = mix(mix(E.core.x + 75 - E.pw / 2, p.fan.x, a), p.grid.x, g);
        var y = mix(mix(H / 2 - E.ph / 2, p.fan.y, a), p.grid.y, g);
        var s = mix(mix(.1, p.fan.s, a), 1, g);
        var o = a > 0 ? Math.min(1, a * 3) : 0;
        var lift = seg(u, 1.55, 1.75);
        if (p.main) {
          s *= 1 + .1 * lift;
          var bs = mode ? 1 : 1.52;
          put(p.el, mix(x, mode ? 28 : 40 + E.pw * (bs - 1) / 2, src), mix(y, mode ? y : 130 + E.ph * (bs - 1) / 2, src), mix(s, bs, src), 0, (mode ? 1 - src : 1) * (1 - go));
          p.el.style.zIndex = 2;
          p.el.style.boxShadow = '0 0 0 ' + (4 * lift * (1 - src)).toFixed(2) + 'px #f3f1ec';
        } else {
          put(p.el, x, y, s * mix(1, .92, src), p.fan.r * a * (1 - g), o * (1 - .6 * lift) * (1 - src));
        }
      });

      var t1 = seg(u, 2.3, 2.46), t2 = seg(u, 2.48, 2.64), t3 = seg(u, 2.66, 2.82);
      var fast = seg(u, 3.02, 3.25), cut = seg(u, 3.2, 3.32), win = seg(u, 3.34, 3.48);
      var lit = [seg(u, 2.24, 2.32) * (1 - seg(u, 2.46, 2.52)), seg(u, 2.46, 2.52) * (1 - seg(u, 2.64, 2.7)), seg(u, 2.64, 2.7) * (1 - seg(u, 2.86, 2.94))];
      var any = Math.max(lit[0], lit[1], lit[2]);
      E.rows.forEach(function (r, i) {
        var a = seg(u, 1.98 + i * .03, 2.2 + i * .03);
        var rank = mix(mix(mix(r.rank[0], r.rank[1], t1), r.rank[2], t2), r.rank[3], t3);
        var o = a * (1 - go);
        if (r.heavy) o *= 1 - .72 * cut; else if (!r.best) o *= 1 - .55 * win;
        put(r.el, E.rx + (1 - a) * 60, E.ry + rank * E.rs, r.best ? 1 + .025 * win : 1, 0, o);
        if (r.best) {
          r.el.style.background = win > .5 ? '#f3f1ec' : '';
          r.el.style.color = win > .5 ? '#0b0b0c' : '';
          r.cells[3].style.color = win > .5 ? '#0b0b0c' : '';
        }
        for (var c = 0; c < 3; c++) r.cells[c].style.opacity = (1 - .65 * any * (1 - lit[c])).toFixed(3);
        r.cells[3].style.opacity = (1 - .65 * any).toFixed(3);
      });
      put(E.speed, 0, 0, 1, 0, fast > 0 ? Math.min(1, fast * 4) * (1 - go) : 0);
      E.speed.lastChild.textContent = Math.round(SPEED * fast) + ' Mb/s';
      E.speed.firstChild.style.setProperty('--p', (fast * SPEED / 80).toFixed(3));

      // La source retenue s'agrandit et devient le lecteur
      var top = E.ry - 20 + E.rs, h = H - 40;
      put(E.play, 0, 0, 1, 0, u > 3.6 ? Math.min(1, go * 5) : 0);
      E.play.style.clipPath = 'inset(' + mix(top, 0, go) + 'px ' + mix(W - E.rx - E.rw, 0, go) + 'px ' + mix(h - top - E.rh, 0, go) + 'px ' + mix(E.rx, 0, go) + 'px round ' + mix(16, 26, go) + 'px)';
      E.playCtl.style.opacity = seg(u, 3.8, 3.95).toFixed(3);
      var time = clamp((u - 3.8) / 1.2, 0, 1);
      E.play.querySelector('.seek').style.setProperty('--p', (.3 + .5 * Math.min(time, .22)).toFixed(4));
      E.phone.querySelector('.seek').style.setProperty('--p', (.3 + .5 * time).toFixed(4));
      var paused = out > .4;
      if (E.paused !== paused) { E.paused = paused; E.play.querySelector('.sc-ctl span').innerHTML = paused ? PLAY : PAUSE; }

      E.app.style.transform = 'scale(' + mix(1, mode ? .8 : .76, out).toFixed(4) + ')';
      E.app.style.filter = out > 0 ? 'brightness(' + mix(1, .5, out).toFixed(3) + ')' : '';
      var fw = mode ? 280 : 262, fh = mode ? 580 : 540;
      put(E.phone, mix(W + 60, W - fw - 24, out), (H - fh) / 2 + (1 - out) * 60, 1, (1 - out) * 9, Math.min(1, out * 3));
    }

    build();
    if (reduce) {
      draw(.72);
      if ('ResizeObserver' in window) new ResizeObserver(function () { if (mode !== narrow.matches) { build(); draw(.72); } else fit(); }).observe(view);
      return;
    }
    root.classList.add('is-live');
    var stage = root.querySelector('.flow-stage');
    var cur = null, raf = 0, active = -1;
    fit();

    function target() {
      var r = root.getBoundingClientRect();
      var run = r.height - stage.offsetHeight;
      var top = parseFloat(getComputedStyle(stage).top) || 0;
      return clamp((top - r.top) / run * 5, -1, 5);
    }
    function chapter(u) {
      var n = clamp(Math.floor(u + .1), 0, 4);
      for (var b = 0; b < bars.length; b++) bars[b].style.setProperty('--p', clamp(u - b, 0, 1).toFixed(3));
      if (n === active) return;
      active = n;
      for (var i = 0; i < steps.length; i++) {
        steps[i].classList.toggle('is-on', i === n);
        steps[i].classList.toggle('is-past', i < n);
      }
    }
    function tick() {
      raf = 0;
      var to = target();
      cur = cur === null ? to : cur + (to - cur) * .16;
      if (Math.abs(to - cur) < .0008) cur = to;
      draw(cur); chapter(cur);
      if (cur !== to) raf = requestAnimationFrame(tick);
    }
    function wake() { if (!raf) raf = requestAnimationFrame(tick); }
    window.addEventListener('scroll', wake, { passive: true });
    window.addEventListener('resize', function () { if (mode !== narrow.matches) build(); fit(); wake(); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { fit(); wake(); });
    tick();
  })();

  /* ---------- Panneaux « Fonctions » : une courte séquence à chaque passage à l'écran ---------- */
  var FX = {
    /** Guide TV. */
    tv: function (box) {
      var g = add(box, 'div', 'epg');
      var img = [1001, 2002, 1007, 1010, 2005, 2003, 1013, 2001, 1009, 1012, 1003, 1021], n = 0;
      var rows = [[300, 380, 300, 420, 300], [420, 300, 340, 320, 360], [260, 340, 440, 300, 320], [380, 360, 280, 380, 300]].map(function (w, r) {
        var row = add(g, 'div', 'epg-row');
        var cells = w.map(function (px) {
          var c = add(row, 'div');
          c.style.width = px + 'px';
          poster(c, img[n++ % img.length]);
          add(c, 'span', '', '<s></s><s></s>');
          return c;
        });
        return { el: row, w: w, cells: cells, x: [-40, -150, -20, -90][r] };
      });
      add(box, 'div', 'epg-now');
      return { len: 16, end: 16, draw: function (t) {
        var now = box.clientWidth * .38 - g.offsetLeft;
        rows.forEach(function (r) {
          var x = r.x - t * 32;
          r.el.style.transform = 'translateX(' + x.toFixed(1) + 'px)';
          var at = x;
          r.cells.forEach(function (c, i) { c.classList.toggle('on', at <= now && now < at + r.w[i] + 10); at += r.w[i] + 10; });
        });
      } };
    },
    /** Recommandations : la carte du dessus part, la suivante arrive. */
    reco: function (box) {
      var d = add(box, 'div', 'deck');
      var cards = [2010, 1001, 1013, 2005, 1007, 2002].map(function (id) { return poster(d, id); });
      var n = cards.length;
      return { len: 11, end: 0, draw: function (t) {
        var s = t / 1.8, i = Math.floor(s), f = seg(s - i, .45, 1);
        cards.forEach(function (c, j) {
          var pos = (j - i % n + n) % n;
          var x, y, r, sc, o = 1;
          if (pos === 0) { x = f * -300; y = f * 30; r = f * -20; sc = 1; o = 1 - seg(f, .5, 1); }
          else {
            var q = pos - f, side = pos % 2 ? 1 : -1;
            x = side * Math.min(q, 3) * 38; y = q * 6; r = side * Math.min(q, 3) * 5; sc = 1 - q * .05; o = clamp(4.4 - q, 0, 1);
          }
          c.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) rotate(' + r.toFixed(2) + 'deg) scale(' + sc.toFixed(3) + ')';
          c.style.opacity = o.toFixed(3);
          c.style.zIndex = n - pos;
        });
      } };
    },
    /** Hors ligne : les titres se téléchargent l'un après l'autre. */
    offline: function (box) {
      var g = add(box, 'div', 'off');
      var it = [1008, 2002, 1005].map(function (id) {
        var c = add(g, 'div');
        poster(c, id); poster(c, id);
        return { el: c, ok: add(c, 'span', '', '<svg viewBox="0 0 24 24"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg>').firstChild };
      });
      return { len: 7, end: 7, draw: function (t) {
        it.forEach(function (o, i) {
          o.el.style.setProperty('--p', clamp((t - .5 - i * 1.5) / 1.9, 0, 1).toFixed(3));
          var s = seg(t, 2.35 + i * 1.5, 2.7 + i * 1.5);
          o.ok.style.transform = 'scale(' + s.toFixed(3) + ')';
        });
      } };
    },
    /** Lecteur : plein cadre, puis mini-lecteur pendant qu'on parcourt les affiches. */
    player: function (box) {
      var rail = add(box, 'div', 'pip-rail');
      [1003, 1007, 2003, 1001, 1013, 2002, 1005, 1010].forEach(function (id) { poster(rail, id); });
      var pip = add(box, 'div', 'pip');
      pic(pip, P + 'f2005.webp');
      var sub = add(pip, 'div', 'sub', '<s style="width:150px"></s><s style="width:96px"></s>');
      var seek = add(pip, 'div', 'seek');
      return { len: 9, end: 6, draw: function (t) {
        var w = box.clientWidth, h = box.clientHeight, m = rail.offsetLeft;
        var s = seg(t, 2, 2.8) * (1 - seg(t, 7.4, 8.2));
        var sw = Math.min(250, w * .52), sh = sw * .6;
        pip.style.left = mix(m, w - sw - 18, s) + 'px'; pip.style.top = mix(40, h - sh - 18, s) + 'px';
        pip.style.width = mix(w - m, sw, s) + 'px'; pip.style.height = mix(h - 40, sh, s) + 'px';
        pip.style.borderRadius = s > 0 ? '16px' : '16px 0 0 0';
        sub.style.opacity = (1 - clamp(s * 3, 0, 1)) * (t % 2 < 1.7 ? 1 : 0);
        sub.firstChild.style.width = (Math.floor(t / 2) % 2 ? 190 : 150) + 'px';
        seek.style.setProperty('--p', (.35 + t * .02).toFixed(3));
        rail.style.transform = 'translateX(' + (-240 * seg(t, 3, 7)).toFixed(1) + 'px)';
      } };
    }
  };
  Array.prototype.forEach.call(document.querySelectorAll('[data-fx]'), function (box) {
    var make = FX[box.getAttribute('data-fx')];
    if (!make) return;
    var fx = make(box), raf = 0, start = 0;
    if (reduce) { fx.draw(fx.end); return; }
    fx.draw(0);
    function frame(ts) {
      if (!start) start = ts;
      var t = Math.min((ts - start) / 1000, fx.len);
      fx.draw(t);
      raf = t < fx.len ? requestAnimationFrame(frame) : 0;
    }
    watch(box, .35, function (on) {
      cancelAnimationFrame(raf); raf = 0;
      if (on) { start = 0; raf = requestAnimationFrame(frame); }
    });
  });

  /* ---------- Famille : changer de profil change les affiches, sortir du profil enfant demande le code ---------- */
  (function () {
    var root = document.querySelector('[data-fam]');
    if (!root) return;
    var img = root.querySelector('img');
    var panel = document.createElement('div');
    panel.className = 'fam-panel';
    panel.innerHTML = '<div class="fam-top"><div class="fam-who" role="group" aria-labelledby="fam-hint"><button type="button" aria-pressed="true"><b aria-hidden="true">A</b>Alex</button><button type="button" aria-pressed="false"><b aria-hidden="true">L</b>Léo</button></div><div class="fam-code" aria-hidden="true"><i></i><i></i><i></i><i></i></div></div><div class="fam-grid" aria-hidden="true"></div>';
    root.replaceChild(panel, img);
    var grid = panel.querySelector('.fam-grid');
    // Titres classés 16+ côté Alex, remplacés côté Léo ; les deux titres communs ne bougent pas.
    [[2003, 1009], [1001], [1019, 1012], [1002, 1016], [1005, 1010], [1003, 1015], [2005, 1014], [1007]].forEach(function (p, i) {
      var c = add(grid, 'div', 'fam-card' + (p[1] ? ' is-swap' : ''));
      c.style.setProperty('--i', i);
      poster(c, p[0]);
      if (p[1]) poster(c, p[1]);
    });
    var btn = panel.querySelectorAll('button');
    var code = panel.querySelector('.fam-code'), dots = code.children;
    var kid = false, busy = [], touched = false;
    function set(v) {
      kid = v;
      panel.classList.toggle('is-kid', v);
      btn[0].setAttribute('aria-pressed', String(!v));
      btn[1].setAttribute('aria-pressed', String(v));
    }
    function clear() {
      busy.forEach(clearTimeout); busy = [];
      code.classList.remove('is-on');
      for (var i = 0; i < 4; i++) dots[i].classList.remove('is-on');
    }
    function go(v) {
      clear();
      if (v === kid) return;
      if (v || reduce) { set(v); return; }
      code.classList.add('is-on');
      for (var i = 0; i < 4; i++) busy.push(setTimeout(function (d) { d.classList.add('is-on'); }, 260 + i * 170, dots[i]));
      busy.push(setTimeout(function () { set(false); }, 1020), setTimeout(clear, 1500));
    }
    btn[0].addEventListener('click', function () { touched = true; go(false); });
    btn[1].addEventListener('click', function () { touched = true; go(true); });
    if (reduce) { set(true); return; }
    watch(panel, .5, function (on) {
      if (on && !touched) { touched = true; busy.push(setTimeout(function () { go(true); }, 1300)); }
    });
  })();

  /* ---------- Watch party : pause d'un côté, pause partout ---------- */
  (function () {
    var root = document.querySelector('[data-party]');
    if (!root) return;
    var old = root.querySelector('img');
    var room = document.createElement('div');
    room.className = 'party-room';
    root.replaceChild(room, old);
    var tvs = [['A', '#55555b'], ['L', '#0f8f77'], ['I', '#7a4fd0']].map(function (p, i) {
      var tv = add(room, 'div', 'party-tv is-paused');
      tv.style.setProperty('--c', p[1]);
      var im = pic(tv, P + 'f1010.webp');
      add(tv, 'b', '', p[0]).setAttribute('aria-hidden', 'true');
      if (i) add(tv, 'em', '', PAUSE).setAttribute('aria-hidden', 'true');
      return { el: tv, img: im, seek: add(tv, 'div', 'seek') };
    });
    var btn = add(tvs[0].el, 'button', 'party-btn', PLAY);
    btn.type = 'button';
    btn.setAttribute('aria-labelledby', 'party-hint');
    btn.setAttribute('aria-pressed', 'true');
    var playing = false, seen = false, touched = false, time = 0, last = 0, raf = 0, timers = [];
    function paint() {
      tvs.forEach(function (tv) {
        tv.seek.style.setProperty('--p', (.22 + (time * .012) % .74).toFixed(4));
        tv.img.style.transform = 'translate(' + (Math.sin(time * .35) * 2.4).toFixed(3) + '%,' + (Math.cos(time * .28) * 1.6).toFixed(3) + '%)';
      });
    }
    function frame(ts) {
      if (last) time += Math.min(.1, (ts - last) / 1000);
      last = ts;
      paint();
      raf = playing && seen && !reduce ? requestAnimationFrame(frame) : 0;
      if (!raf) last = 0;
    }
    function set(v) {
      playing = v;
      btn.innerHTML = v ? PAUSE : PLAY;
      btn.setAttribute('aria-pressed', String(!v));
      tvs.forEach(function (tv, i) { timers.push(setTimeout(function () { tv.el.classList.toggle('is-paused', !v); }, i * 130)); });
      if (v && !raf) raf = requestAnimationFrame(frame);
    }
    btn.addEventListener('click', function () { touched = true; timers.forEach(clearTimeout); timers = []; set(!playing); });
    paint();
    if (reduce) return;
    var shown = false;
    watch(room, .5, function (on) {
      seen = on;
      if (!on) return;
      if (!shown) {
        shown = true;
        timers.push(setTimeout(function () { if (!touched) set(true); }, 500));
        timers.push(setTimeout(function () { if (!touched) set(false); }, 4200));
        timers.push(setTimeout(function () { if (!touched) set(true); }, 5800));
        timers.push(setTimeout(function () { if (!touched) set(false); }, 16000));
      } else if (playing && !raf) raf = requestAnimationFrame(frame);
    });
  })();
})();
