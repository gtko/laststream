/*
 * Page des clés bêta (LAST-1712). Le stock et les demandes passent par l'app (app.laststream.app/user/beta/keys) :
 *   GET  → { open, total, remaining, ttlDays, siteKey }
 *   POST { email, lang, token?, website } → { sent, remaining }, ou { waitlisted: true } quand le stock est vide (liste d'attente)
 * La clé n'apparaît jamais ici : elle part par e-mail. Les textes viennent de la page (#bk-msgs), donc de sa traduction.
 */
(function () {
  'use strict';
  var root = document.querySelector('[data-beta]');
  if (!root) return;

  var API = 'https://app.laststream.app/user/beta/keys';
  var POLL_MS = 20000;
  var MAX_CELLS = 300;
  var ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var $ = function (sel) { return root.querySelector(sel); };
  var msgs = {};
  [].forEach.call(document.querySelectorAll('#bk-msgs [data-m]'), function (el) { msgs[el.getAttribute('data-m')] = el.textContent; });
  var msg = function (key, n) { return (msgs[key] || '').replace('{n}', String(n)); };

  var form = $('#bk-form');
  var email = $('#bk-email');
  var submit = $('.bk-submit');
  var submitLabel = $('[data-submit]');
  var submitText = submitLabel.textContent;
  var submitText0 = submitText;
  var hint = $('.bk-hint');
  var hintText = hint.textContent;
  var waitHead = $('[data-wait-head]');
  var stamp = $('[data-stamp]');
  var out = $('#bk-msg');
  var live = $('.bk-live');
  var liveText = $('[data-live]');
  var card = $('[data-card]');
  var keyEl = $('[data-key]');
  var serial = $('[data-serial]');
  var odo = $('[data-odo]');
  var cells = $('[data-cells]');
  var leftLabel = $('[data-left]');
  var totalEl = $('[data-total-n]');

  var state = { total: null, remaining: null, open: null, siteKey: null, sent: false, waiting: false, token: '', widget: null };

  /* ---------- Compteur à rouleaux ---------- */
  function odoBuild(digits) {
    odo.textContent = '';
    for (var i = 0; i < digits; i++) {
      var col = document.createElement('span');
      col.className = 'bk-col';
      for (var d = 0; d < 10; d++) { var s = document.createElement('span'); s.textContent = String(d); col.appendChild(s); }
      odo.appendChild(col);
    }
  }
  function odoSet(value, digits) {
    if (odo.children.length !== digits) odoBuild(digits);
    var text = String(value);
    while (text.length < digits) text = ' ' + text;
    [].forEach.call(odo.children, function (col, i) {
      var ch = text.charAt(i);
      col.style.display = ch === ' ' ? 'none' : '';
      col.style.transitionDelay = (digits - 1 - i) * 90 + 'ms';
      col.style.transform = 'translateY(-' + (ch === ' ' ? 0 : Number(ch)) + 'em)';
    });
    odo.setAttribute('aria-label', String(value));
  }

  /* ---------- Une case par clé ---------- */
  function cellsBuild(total) {
    cells.textContent = '';
    cells.classList.toggle('is-bar', total > MAX_CELLS);
    if (total > MAX_CELLS) { cells.appendChild(document.createElement('i')); return; }
    cells.style.setProperty('--cols', String(total <= 60 ? 10 : total <= 160 ? 20 : 30));
    for (var i = 0; i < total; i++) cells.appendChild(document.createElement('i'));
  }
  /** Les `taken` premières cases sont éteintes ; la suivante (la prochaine clé) bat. `fresh` : première peinture, en vague. */
  function cellsPaint(total, remaining, fresh) {
    if (cells.classList.contains('is-bar')) { cells.firstChild.style.setProperty('--pct', (total ? (remaining / total) * 100 : 0) + '%'); return; }
    var taken = total - remaining;
    [].forEach.call(cells.children, function (cell, i) {
      var apply = function () {
        cell.classList.add('is-on');
        var gone = i < taken;
        if (gone && !cell.classList.contains('is-gone') && !fresh) {
          cell.classList.remove('is-take');
          void cell.offsetWidth;
          cell.classList.add('is-take');
        }
        cell.classList.toggle('is-gone', gone);
        cell.classList.toggle('is-next', i === taken && remaining > 0);
      };
      if (fresh && !reduce) {
        // D'abord toutes les cases s'allument en vague, puis celles déjà parties s'éteignent une à une.
        setTimeout(function () { cell.classList.add('is-on'); }, 250 + i * 9);
        setTimeout(apply, 900 + total * 9 + (i < taken ? i * 22 : 0));
      } else apply();
    });
  }

  /* ---------- La clé qui se cherche ---------- */
  var KEY_SHAPE = 'LS-XXXX-XXXX-XXXX';
  var keyChars = KEY_SHAPE.split('');
  var shuffle = null;
  var rand = function () { return ALPHABET.charAt(Math.floor(Math.random() * ALPHABET.length)); };
  function keyDraw() { keyEl.textContent = keyChars.join(''); }
  function keyStart() {
    keyChars = KEY_SHAPE.split('').map(function (c) { return c === 'X' ? rand() : c; });
    keyDraw();
    if (reduce || shuffle) return;
    shuffle = setInterval(function () {
      if (document.hidden) return;
      for (var n = 0; n < 2; n++) {
        var i = 3 + Math.floor(Math.random() * 14);
        if (KEY_SHAPE.charAt(i) === 'X') keyChars[i] = rand();
      }
      keyDraw();
    }, 85);
  }
  function keyStop(mask) {
    if (shuffle) { clearInterval(shuffle); shuffle = null; }
    if (mask) { keyChars = KEY_SHAPE.split('').map(function (c) { return c === 'X' ? '•' : c; }); keyDraw(); }
  }

  /* ---------- Carte qui suit le pointeur ---------- */
  var stage = $('.bk-stage');
  if (!reduce && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    stage.addEventListener('pointermove', function (e) {
      var r = card.getBoundingClientRect();
      var x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      var y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      card.classList.add('is-held');
      card.style.setProperty('--ry', ((x - 0.5) * 16).toFixed(2) + 'deg');
      card.style.setProperty('--rx', ((0.5 - y) * 12).toFixed(2) + 'deg');
      card.style.setProperty('--gx', (x * 100).toFixed(1) + '%');
      card.style.setProperty('--gy', (y * 100).toFixed(1) + '%');
    });
    stage.addEventListener('pointerleave', function () {
      card.classList.remove('is-held');
      card.style.setProperty('--ry', '0deg');
      card.style.setProperty('--rx', '0deg');
    });
  }

  /* ---------- État ---------- */
  function show(id) {
    ['bk-form', 'bk-done', 'bk-wait', 'bk-sold', 'bk-closed'].forEach(function (name) {
      var el = document.getElementById(name);
      if (el) el.hidden = name !== id;
    });
  }
  function pad(n, len) { var s = String(n); while (s.length < len) s = '0' + s; return s; }

  function render(data, fresh) {
    var changed = state.remaining !== null && data.remaining !== state.remaining;
    var rebuilt = state.total !== data.total;
    state.total = data.total; state.remaining = data.remaining; state.open = data.open;
    var total = data.total;
    var left = data.remaining;
    var digits = Math.max(2, String(total).length);

    live.classList.toggle('is-off', !data.open || left === 0);
    liveText.textContent = !data.open ? msg('live-closed') : left === 0 ? msg('live-none') : left === 1 ? msg('live-one') : msg('live-many', left);
    if (changed && !reduce) { live.classList.remove('is-bump'); void live.offsetWidth; live.classList.add('is-bump'); }

    totalEl.textContent = String(total);
    leftLabel.textContent = left === 1 ? msg('left-one') : msg('left-many');
    if (rebuilt) { odoBuild(digits); cellsBuild(total); }
    if (fresh && !reduce) { odoSet(total, digits); setTimeout(function () { odoSet(left, digits); }, 900 + Math.min(total, MAX_CELLS) * 9); }
    else odoSet(left, digits);
    cellsPaint(total, left, fresh || rebuilt);

    if (!state.sent) {
      serial.textContent = left > 0 ? pad(total - left + 1, digits) + ' / ' + total : '— / ' + total;
      card.classList.toggle('is-empty', !data.open || left === 0);
      if (data.open && left > 0) keyStart(); else keyStop(true);
      // Stock vide : le formulaire reste, en liste d'attente (la clé partira à la prochaine ouverture).
      var waiting = data.open && left === 0;
      if (waiting !== state.waiting) {
        state.waiting = waiting;
        waitHead.hidden = !waiting;
        submitText = waiting ? msg('wait-submit') : submitText0;
        if (!submit.disabled) submitLabel.textContent = submitText;
        hint.textContent = waiting ? msg('wait-hint') : hintText;
      }
      if (!state.full) show(data.open ? 'bk-form' : 'bk-closed');
    }
  }

  function closed() {
    if (state.total !== null) return; // une lecture a déjà réussi : on garde le dernier état connu
    live.classList.add('is-off');
    liveText.textContent = msg('live-closed');
    card.classList.add('is-empty');
    keyStop(true);
    root.querySelector('.bk-meter').hidden = true;
    show('bk-closed');
  }

  function load(fresh) {
    return fetch(API, { credentials: 'omit', cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(function (data) {
        if (!data || typeof data.total !== 'number' || typeof data.remaining !== 'number') throw new Error('forme');
        root.querySelector('.bk-meter').hidden = false;
        if (data.siteKey && !state.siteKey) { state.siteKey = data.siteKey; captcha(); }
        render({ open: data.open === true, total: Math.max(0, data.total), remaining: Math.max(0, Math.min(data.remaining, data.total)) }, fresh);
      })
      .catch(closed);
  }

  /* ---------- Captcha Turnstile (seulement si le serveur en publie la clé) ---------- */
  function captcha() {
    window.__bkTurnstile = function () {
      state.widget = window.turnstile.render('#bk-captcha', {
        sitekey: state.siteKey, theme: 'dark', size: 'flexible', appearance: 'interaction-only',
        language: document.documentElement.lang || 'auto',
        callback: function (token) { state.token = token; },
        'expired-callback': function () { state.token = ''; },
        'error-callback': function () { state.token = ''; },
      });
    };
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__bkTurnstile';
    s.async = true;
    document.head.appendChild(s);
  }
  function captchaReset() {
    state.token = '';
    if (state.widget !== null && window.turnstile) window.turnstile.reset(state.widget);
  }
  /** Jeton du captcha, attendu quelques secondes s'il n'est pas encore prêt. Sans captcha : chaîne vide tout de suite. */
  function tokenReady() {
    if (!state.siteKey || state.token) return Promise.resolve(state.token);
    say(msg('checking'), true);
    return new Promise(function (resolve) {
      var tries = 0;
      var t = setInterval(function () {
        if (state.token || ++tries > 40) { clearInterval(t); resolve(state.token); }
      }, 250);
    });
  }

  /* ---------- Demande ---------- */
  function say(text, info) {
    out.textContent = text || '';
    out.classList.toggle('is-info', !!info);
  }
  function fail(text, field) {
    say(text);
    if (field) { email.setAttribute('aria-invalid', 'true'); email.focus(); }
    if (!reduce) { form.classList.remove('is-shake'); void form.offsetWidth; form.classList.add('is-shake'); }
  }
  function busy(on) {
    submit.disabled = on;
    submit.classList.toggle('is-busy', on);
    submitLabel.textContent = on ? msg('sending') : submitText;
  }

  function sent(address, remaining) {
    state.sent = true;
    root.querySelector('[data-sent-to]').textContent = address;
    show('bk-done');
    keyStop(true);
    card.classList.remove('is-empty');
    card.classList.add('is-sent');
    if (typeof remaining === 'number' && state.total !== null) render({ open: true, total: state.total, remaining: Math.max(0, Math.min(remaining, state.total)) }, false);
    var done = document.getElementById('bk-done');
    done.focus({ preventScroll: true });
  }

  function waitlisted(address) {
    state.sent = true;
    root.querySelector('[data-wait-to]').textContent = address;
    show('bk-wait');
    keyStop(true);
    stamp.textContent = msg('stamp-wait');
    card.classList.remove('is-empty');
    card.classList.add('is-sent');
    document.getElementById('bk-wait').focus({ preventScroll: true });
  }

  email.addEventListener('input', function () { email.removeAttribute('aria-invalid'); say(''); });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (submit.disabled) return;
    var address = email.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address)) { fail(msg('e-email'), true); return; }
    busy(true);
    say('');
    tokenReady().then(function (token) {
      if (state.siteKey && !token) { busy(false); fail(msg('e-captcha')); return null; }
      var body = { email: address, lang: document.documentElement.lang || 'fr', website: form.elements.website.value };
      if (token) body.token = token;
      return fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit' })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j || {} }; }); })
        .then(function (res) {
          busy(false);
          if (res.status === 200 && res.body.sent) { sent(address, res.body.remaining); return; }
          if (res.status === 200 && res.body.waitlisted) { waitlisted(address); load(false); return; }
          captchaReset();
          var code = res.body.error;
          if (res.status === 410) { state.full = true; show('bk-sold'); return; }
          if (res.status === 404) { state.total = null; closed(); return; }
          if (code === 'invalid_email') fail(msg('e-email'), true);
          else if (code === 'captcha_failed') fail(msg('e-captcha'));
          else if (code === 'beta_key_used') fail(msg('e-used'), true);
          else if (res.status === 429) fail(msg('e-rate'));
          else if (code === 'mail_unavailable') fail(msg('e-mail'));
          else fail(msg('e-any'));
        });
    }).catch(function () { busy(false); captchaReset(); fail(msg('e-any')); });
  });

  /* ---------- Départ ---------- */
  keyStart();
  load(true);
  setInterval(function () { if (!document.hidden) load(false); }, POLL_MS);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) load(false); });
})();
