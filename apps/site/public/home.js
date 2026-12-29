/* Accueil Laststream (FR et EN) : menu, télé à zapper, révélations, compteurs, démo vidéo.
   Les téléchargements dynamiques (/api/<plateforme>) restent dans /app.js. */
(function () {
  'use strict';

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var supportsSDA = !!(window.CSS && CSS.supports && CSS.supports('animation-timeline: view()'));
  var header = document.querySelector('.site-header');
  var MENU_MAX = 1080; // aligné sur la media query du menu dans home.css

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function onMQ(mq, fn) {
    if (mq.addEventListener) mq.addEventListener('change', fn);
    else if (mq.addListener) mq.addListener(fn);
  }

  /* ---------- Menu mobile ---------- */
  var toggle = document.querySelector('.menu-toggle');
  var nav = document.getElementById('nav');
  function setMenu(open) {
    toggle.setAttribute('aria-expanded', String(open));
    nav.classList.toggle('is-open', open);
    var label = toggle.querySelector('.sr-only');
    if (label) label.textContent = toggle.getAttribute(open ? 'data-close' : 'data-open') || '';
  }
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      setMenu(toggle.getAttribute('aria-expanded') !== 'true');
    });
    nav.addEventListener('click', function (e) {
      if (e.target.closest('a')) setMenu(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('is-open')) { setMenu(false); toggle.focus(); }
    });
    onMQ(window.matchMedia('(min-width: ' + (MENU_MAX + 1) + 'px)'), function (m) { if (m.matches) setMenu(false); });
  }

  /* ---------- Télé du héro : la télécommande change l'écran affiché ---------- */
  (function () {
    var root = document.querySelector('[data-zap]');
    if (!root) return;
    var imgs = Array.prototype.slice.call(root.querySelectorAll('.tv-img'));
    var caps = Array.prototype.slice.call(root.querySelectorAll('.zap-cap'));
    var keys = Array.prototype.slice.call(root.querySelectorAll('[data-zap-ch]'));
    var num = root.querySelector('[data-zap-num]');
    var name = root.querySelector('[data-zap-name]');
    var capBox = root.querySelector('.zap-caps');
    if (!keys.length || !num || !name) return;
    var current = 0, auto = null, osdTimer = null, zapTimer = null, visible = false;

    // Un libellé trop long pour sa touche (selon la langue) rétrécit au lieu d'être coupé.
    function fitKeys() {
      keys.forEach(function (k) {
        var s = k.querySelector('span');
        if (!s) return;
        s.style.fontSize = '';
        var size = parseFloat(getComputedStyle(s).fontSize) || 11;
        while (s.scrollWidth > s.clientWidth + 1 && size > 8) { size -= .5; s.style.fontSize = size + 'px'; }
      });
    }
    fitKeys();
    window.addEventListener('resize', fitKeys);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitKeys);

    function osd(ms) {
      num.textContent = String(current + 1);
      name.textContent = keys[current].textContent.trim();
      root.classList.add('is-osd');
      clearTimeout(osdTimer);
      osdTimer = setTimeout(function () { root.classList.remove('is-osd'); }, ms);
    }
    function show(i, byUser) {
      i = (i + keys.length) % keys.length;
      if (byUser) {
        root.classList.add('is-touched');
        if (capBox) capBox.setAttribute('aria-live', 'polite'); // annoncé seulement quand c'est la personne qui zappe
        stop();
      }
      if (i === current) { osd(2600); return; }
      current = i;
      imgs.forEach(function (im, n) {
        im.classList.toggle('is-on', n === i);
        if (n === i) im.removeAttribute('aria-hidden'); else im.setAttribute('aria-hidden', 'true');
      });
      caps.forEach(function (c, n) { c.classList.toggle('is-on', n === i); });
      keys.forEach(function (b, n) { b.setAttribute('aria-pressed', String(n === i)); });
      if (!reduce.matches) {
        root.classList.remove('is-zap');
        void root.offsetWidth; // relance l'animation de neige
        root.classList.add('is-zap');
        clearTimeout(zapTimer);
        zapTimer = setTimeout(function () { root.classList.remove('is-zap'); }, 320);
      }
      osd(2600);
    }
    function stop() { if (auto) { clearInterval(auto); auto = null; } }
    function start() {
      if (auto || reduce.matches || root.classList.contains('is-touched') || !visible) return;
      auto = setInterval(function () { show(current + 1, false); }, 3800);
    }

    keys.forEach(function (b, n) { b.addEventListener('click', function () { show(n, true); }); });
    Array.prototype.forEach.call(root.querySelectorAll('[data-zap-step]'), function (b) {
      b.addEventListener('click', function () { show(current + parseInt(b.getAttribute('data-zap-step'), 10), true); });
    });
    root.addEventListener('keydown', function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); show(current + 1, true); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); show(current - 1, true); }
      else if (/^[1-9]$/.test(e.key) && +e.key <= keys.length) { show(+e.key - 1, true); }
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (en) {
        visible = en[0].isIntersecting;
        if (visible) start(); else stop();
      }, { threshold: 0.35 }).observe(root);
    } else { visible = true; start(); }
    onMQ(reduce, function () { if (reduce.matches) stop(); else start(); });
    osd(3200);
  })();

  /* ---------- Titres qui se remplissent ---------- */
  var fills = Array.prototype.slice.call(document.querySelectorAll('.fill'));
  fills.forEach(function (el) {
    var top = document.createElement('span');
    top.className = 'fill-top';
    top.setAttribute('aria-hidden', 'true');
    top.textContent = el.textContent;
    el.appendChild(top);
    el.classList.add('fill-ready');
  });

  /* ---------- Révélations + remplissage (repli IntersectionObserver) ---------- */
  var revealEls = document.querySelectorAll('[data-reveal]');
  function showAll() {
    revealEls.forEach(function (el) { el.classList.add('is-in'); });
    fills.forEach(function (el) { el.classList.add('is-in'); });
  }
  if ('IntersectionObserver' in window && !reduce.matches) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
      });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.15 });
    revealEls.forEach(function (el) { io.observe(el); });
    if (!supportsSDA) {
      var ioFill = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) { en.target.classList.add('is-in'); ioFill.unobserve(en.target); }
        });
      }, { rootMargin: '0px 0px -20% 0px', threshold: 0.6 });
      fills.forEach(function (el) { ioFill.observe(el); });
    }
  } else {
    showAll();
  }

  /* ---------- Compteurs animés ---------- */
  var counters = document.querySelectorAll('.count');
  function runCounter(el) {
    var to = parseFloat(el.getAttribute('data-to')) || 0;
    var from = parseFloat(el.getAttribute('data-from')) || 0;
    var dur = 1700;
    var start = null;
    function step(ts) {
      if (start === null) start = ts;
      var p = clamp((ts - start) / dur, 0, 1);
      var e = p === 1 ? 1 : 1 - Math.pow(2, -10 * p);
      el.textContent = String(Math.round(lerp(from, to, e)));
      if (p < 1) requestAnimationFrame(step);
    }
    el.textContent = String(from);
    requestAnimationFrame(step);
  }
  if ('IntersectionObserver' in window && !reduce.matches) {
    var ioCount = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { runCounter(en.target); ioCount.unobserve(en.target); }
      });
    }, { threshold: 0.8 });
    counters.forEach(function (el) { ioCount.observe(el); });
  }

  /* ---------- En-tête : filet dès que la page défile ---------- */
  var ticking = false;
  function frame() {
    ticking = false;
    if (header) header.classList.toggle('is-scrolled', (window.scrollY || window.pageYOffset) > 8);
  }
  function onScroll() {
    if (!ticking) { ticking = true; requestAnimationFrame(frame); }
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onMQ(reduce, function () { if (reduce.matches) showAll(); });
  onScroll();

  /* ---------- Démo vidéo : choix de la langue (FR / EN) ---------- */
  (function () {
    var video = document.querySelector('[data-demo-video]');
    if (!video) return;
    var buttons = document.querySelectorAll('[data-demo-lang]');
    var current = (video.querySelector('source') || video).getAttribute('src').indexOf('-en.') > -1 ? 'en' : 'fr';
    function setLang(lang) {
      if (lang === current) return;
      var wasPlaying = !video.paused && !video.ended;
      current = lang;
      for (var i = 0; i < buttons.length; i++) {
        buttons[i].setAttribute('aria-pressed', String(buttons[i].getAttribute('data-demo-lang') === lang));
      }
      video.pause();
      video.poster = '/assets/demo/poster-' + lang + '.webp';
      var source = video.querySelector('source');
      if (source) source.src = '/assets/demo/demo-' + lang + '.mp4';
      else video.src = '/assets/demo/demo-' + lang + '.mp4';
      video.load();
      if (wasPlaying) {
        var p = video.play();
        if (p && p.catch) p.catch(function () {});
      }
    }
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener('click', function (e) {
        setLang(e.currentTarget.getAttribute('data-demo-lang'));
      });
    }
  })();

})();
