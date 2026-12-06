/*
 * Page de paiement du site (LAST-1670). Le visiteur paie sur laststream.app, sans compte : l'app (app.laststream.app)
 * ouvre une session Stripe Checkout en ui_mode « custom » et renvoie son secret client ; le Payment Element de Stripe.js
 * (iframe Stripe, aux couleurs du site) encaisse. Après le paiement, Stripe renvoie sur
 * app.laststream.app/user/billing/paid, qui affiche le lien d'inscription (envoyé aussi par e-mail).
 * Les textes affichés par ce script sont dans #pay-msg (traduits avec la page par scripts/i18n-site.mjs).
 * Sans clé publiable côté serveur, ou si Stripe.js ne se charge pas : repli sur la page Stripe Checkout hébergée.
 */
(function () {
  'use strict';
  var APP = 'https://app.laststream.app';
  var API = APP + '/user/billing/signup-checkout';
  var HOSTED = APP + '/user/billing/subscribe';
  var MIN_EUROS = 24;
  var MAX_EUROS = 999999;
  /** Langues de Stripe Elements (les autres : « auto », langue du navigateur). */
  var STRIPE_LOCALES = ['ar', 'bg', 'cs', 'da', 'de', 'el', 'en', 'en-GB', 'es', 'es-419', 'et', 'fi', 'fil', 'fr', 'fr-CA', 'he', 'hr', 'hu', 'id', 'it', 'ja', 'ko', 'lt', 'lv', 'ms', 'mt', 'nb', 'nl', 'pl', 'pt', 'pt-BR', 'ro', 'ru', 'sk', 'sl', 'sv', 'th', 'tr', 'vi', 'zh', 'zh-HK', 'zh-TW'];

  var lang = document.documentElement.lang || 'en';
  var $ = function (id) { return document.getElementById(id); };
  var form = $('pay-form');
  if (!form) return;
  var submit = $('pay-submit');
  var errorBox = $('pay-error');
  var mount = $('pay-element');
  var addressMount = $('pay-address');
  var email = $('pay-email');
  var euros = $('pay-euros');
  var amountBox = $('pay-amount');
  var codeInput = $('pay-code');
  var codeBtn = $('pay-code-apply');
  var codeMsg = $('pay-code-msg');
  var expressBox = $('pay-express-box');
  var expressMount = $('pay-express');
  var cardBtn = $('pay-cardbtn');
  var cardBox = $('pay-cardbox');
  var payStep = $('pay-paystep');
  var consent = $('pay-consent');
  var legal = $('pay-legal');
  var loadingHtml = mount.innerHTML;
  var applyLabel = codeBtn.textContent;

  /** Montants affichés avant la réponse du serveur (centimes) : essai 0,50 € pendant 48 h, puis 24 € par an. */
  var DEFAULTS = { today: 50, yearly: MIN_EUROS * 100, currency: 'eur', trialDays: 2 };
  var state = { seq: 0, stripe: null, pk: null, checkout: null, actions: null, payment: null, address: null, express: null, cardOpen: false, hosted: null, summary: null, base: DEFAULTS.yearly, code: null, busy: false };

  function msg(key) {
    var el = document.querySelector('#pay-msg [data-k="' + key + '"]');
    return el ? el.textContent.trim() : '';
  }

  function stripeLocale() {
    var l = lang === 'zh-CN' ? 'zh' : lang;
    if (STRIPE_LOCALES.indexOf(l) >= 0) return l;
    var base = l.split('-')[0];
    return STRIPE_LOCALES.indexOf(base) >= 0 ? base : 'auto';
  }

  function money(cents, currency) {
    try {
      return new Intl.NumberFormat(lang, { style: 'currency', currency: String(currency || 'eur').toUpperCase(), minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
    } catch (_) {
      return (cents / 100).toFixed(cents % 100 ? 2 : 0) + ' ' + String(currency || 'EUR').toUpperCase();
    }
  }

  function setAll(selector, text) {
    var els = document.querySelectorAll(selector);
    for (var i = 0; i < els.length; i++) els[i].textContent = text;
  }

  function plan() {
    var checked = form.ownerDocument.querySelector('input[name="plan"]:checked');
    return checked ? checked.value : 'standard';
  }

  /** Montant annuel choisi en euros entiers, ou null s'il est invalide. Tarif de base : undefined. */
  function chosenEuros() {
    if (plan() !== 'jadore') return undefined;
    var raw = String(euros.value).trim();
    if (!/^\d{1,7}$/.test(raw)) return null;
    var n = Number(raw);
    return n >= MIN_EUROS && n <= MAX_EUROS ? n : null;
  }

  function hostedUrl() {
    var n = chosenEuros();
    return HOSTED + (typeof n === 'number' ? '?euros=' + n : '');
  }

  function showError(text, withFallback) {
    errorBox.textContent = text;
    if (withFallback) {
      var a = document.createElement('a');
      a.href = hostedUrl();
      a.textContent = msg('fallback');
      errorBox.appendChild(document.createTextNode(' '));
      errorBox.appendChild(a);
    }
    errorBox.hidden = false;
  }

  function clearError() {
    errorBox.hidden = true;
    errorBox.textContent = '';
  }

  /** Montants et date de fin d'essai : étapes, total, bouton, mention légale. */
  function render(today, yearly) {
    var s = state.summary || DEFAULTS;
    setAll('[data-today]', money(today, s.currency));
    setAll('[data-yearly]', money(yearly, s.currency));
    if (s.trialDays > 0) {
      var end = new Date(Date.now() + s.trialDays * 24 * 3600 * 1000);
      var label;
      try {
        label = new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeStyle: 'short' }).format(end);
      } catch (_) {
        label = end.toLocaleString();
      }
      var times = document.querySelectorAll('time[data-trial-date]');
      for (var i = 0; i < times.length; i++) {
        times[i].textContent = label;
        times[i].setAttribute('datetime', end.toISOString());
      }
    }
  }

  /**
   * Affiche tout de suite le montant choisi (sans attendre Stripe) : « Soutenir, J'adore » = le montant saisi, sinon le
   * prix de base. Montant invalide : rien ne change, le message d'erreur s'en charge.
   */
  function preview() {
    var n = chosenEuros();
    if (n === null) return;
    var s = state.summary || DEFAULTS;
    render(s.today, typeof n === 'number' ? n * 100 : state.base);
  }

  /** Totaux relus sur la session Stripe (code promo appliqué ou retiré). */
  function fromSession(session) {
    var s = state.summary;
    if (!s || !session) return;
    var today = session.total && session.total.total && typeof session.total.total.minorUnitsAmount === 'number' ? session.total.total.minorUnitsAmount : s.today;
    var next = session.recurring && session.recurring.dueNext && session.recurring.dueNext.total;
    var yearly = next && typeof next.minorUnitsAmount === 'number' ? next.minorUnitsAmount : s.yearly;
    render(today, yearly);
  }

  function appearance() {
    var origin = location.origin;
    return {
      appearance: {
        theme: 'night',
        variables: {
          colorPrimary: '#ff5a36',
          colorBackground: '#1a1722',
          colorText: '#f4f2f7',
          colorTextSecondary: '#b3afc0',
          colorTextPlaceholder: '#8a8598',
          colorDanger: '#ff8a8a',
          colorIcon: '#b3afc0',
          fontFamily: '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
          fontSizeBase: '16px',
          borderRadius: '12px',
          spacingUnit: '4px',
        },
        rules: {
          '.Input': { border: '1px solid #2e2a3b', boxShadow: 'none', padding: '12px 14px' },
          '.Input:focus': { border: '1px solid #ff5a36', boxShadow: '0 0 0 3px rgba(255, 90, 54, 0.16)' },
          '.Label': { fontWeight: '600', color: '#f4f2f7' },
          '.Tab': { border: '1px solid #2e2a3b', backgroundColor: '#1a1722', boxShadow: 'none' },
          '.Tab:hover': { borderColor: '#4a4560' },
          '.Tab--selected, .Tab--selected:hover': { borderColor: '#ff5a36', boxShadow: '0 0 0 1px #ff5a36', backgroundColor: '#231f2e' },
          '.AccordionItem': { border: '1px solid #2e2a3b', backgroundColor: '#1a1722', boxShadow: 'none' },
        },
      },
      fonts: [400, 500, 600].map(function (w) {
        return { family: 'Plus Jakarta Sans', src: 'url(' + origin + '/assets/fonts/jakarta-latin-' + w + '.woff2)', weight: String(w), display: 'swap' };
      }),
    };
  }

  function teardown() {
    try { if (state.payment) state.payment.destroy(); } catch (_) { /* déjà détruit */ }
    try { if (state.address) state.address.destroy(); } catch (_) { /* déjà détruit */ }
    try { if (state.express) state.express.destroy(); } catch (_) { /* déjà détruit */ }
    state.payment = state.address = state.express = state.checkout = state.actions = state.hosted = null;
    expressBox.hidden = true;
    state.code = null;
    codeMsg.textContent = '';
    codeMsg.className = 'pay-code-msg';
    codeBtn.textContent = applyLabel;
    codeInput.disabled = false;
  }

  /** (Re)crée la session Stripe pour la formule choisie et monte le formulaire de paiement. */
  function load() {
    var n = chosenEuros();
    euros.setAttribute('aria-invalid', n === null ? 'true' : 'false');
    if (n === null) {
      submit.disabled = true;
      showError(msg('amount'));
      return;
    }
    clearError();
    var seq = ++state.seq;
    teardown();
    submit.disabled = true;
    mount.innerHTML = loadingHtml;
    addressMount.hidden = true;
    var body = { ui: 'elements' };
    if (typeof n === 'number') body.amount = n * 100;
    fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit' })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error(j && j.error === 'amount_too_low' ? 'amount' : 'load');
          return j;
        });
      })
      .then(function (j) {
        if (seq !== state.seq) return;
        if (typeof j.url === 'string' && j.url.startsWith('https://checkout.stripe.com/')) {
          // Page de paiement pas encore activée côté serveur : le bouton mène à la page Stripe hébergée.
          state.hosted = j.url;
          preview();
          email.closest('.pay-field').hidden = true;
          $('pay-promo').hidden = true;
          closeCard();
          return;
        }
        if (typeof j.clientSecret !== 'string' || typeof j.publishableKey !== 'string' || typeof window.Stripe !== 'function') throw new Error('load');
        state.summary = { today: j.today, yearly: j.yearly, currency: j.currency, trialDays: j.trialDays };
        if (typeof n !== 'number') state.base = j.yearly;
        render(j.today, j.yearly);
        if (!state.stripe || state.pk !== j.publishableKey) {
          state.stripe = window.Stripe(j.publishableKey, { locale: stripeLocale() });
          state.pk = j.publishableKey;
        }
        var checkout = state.stripe.initCheckout({ clientSecret: j.clientSecret, elementsOptions: appearance() });
        state.checkout = checkout;
        mount.innerHTML = '';
        // Apple Pay, Google Pay, PayPal… : boutons en haut de la carte (Express Checkout Element). Le formulaire « Carte
        // bancaire » ne les répète pas.
        state.payment = checkout.createPaymentElement({ layout: { type: 'tabs' }, wallets: { applePay: 'never', googlePay: 'never' } });
        state.payment.mount(mount);
        try {
          var express = checkout.createExpressCheckoutElement({ buttonHeight: 50, layout: { maxColumns: 2, maxRows: 2, overflow: 'auto' } });
          state.express = express;
          express.on('ready', function (ev) {
            if (seq !== state.seq) return;
            var available = ev && ev.availablePaymentMethods;
            var any = false;
            if (available) for (var key in available) if (available[key]) any = true;
            expressBox.hidden = !any;
          });
          express.on('confirm', function (ev) {
            if (!state.actions) return;
            clearError();
            // E-mail : celui du portefeuille (Apple Pay, Google Pay…), repris par Stripe.
            state.actions.confirm({ expressCheckoutConfirmEvent: ev }).then(function (r) {
              if (r && r.type === 'error') showError((r.error && r.error.message) || msg('fail'));
            }, function () { showError(msg('fail')); });
          });
          express.mount(expressMount);
        } catch (_) {
          expressBox.hidden = true;
        }
        if (j.address) {
          addressMount.hidden = false;
          state.address = checkout.createBillingAddressElement();
          state.address.mount(addressMount);
        }
        checkout.on('change', function (session) { if (seq === state.seq) fromSession(session); });
        return checkout.loadActions().then(function (res) {
          if (seq !== state.seq) return;
          if (!res || res.type !== 'success') throw new Error('load');
          state.actions = res.actions;
          try { fromSession(res.actions.getSession()); } catch (_) { /* totaux du serveur */ }
          submit.disabled = false;
        });
      })
      .catch(function (err) {
        if (seq !== state.seq) return;
        mount.innerHTML = '';
        showError(msg(err && err.message === 'amount' ? 'amount' : 'load'), err && err.message !== 'amount');
      });
  }

  /** « Carte bancaire » : déplie le formulaire de carte sur place, la case à cocher et le bouton Payer. */
  function openCard() {
    state.cardOpen = true;
    cardBtn.hidden = true;
    cardBtn.setAttribute('aria-expanded', 'true');
    cardBox.hidden = false;
    payStep.hidden = false;
    legal.hidden = true;
  }

  function closeCard() {
    state.cardOpen = false;
    cardBtn.hidden = false;
    cardBtn.setAttribute('aria-expanded', 'false');
    cardBox.hidden = true;
    payStep.hidden = true;
    legal.hidden = false;
  }

  cardBtn.addEventListener('click', function () {
    clearError();
    if (state.hosted) { location.assign(state.hosted); return; }
    openCard();
    try { if (state.payment) state.payment.focus(); } catch (_) { /* pas encore prêt */ }
  });

  consent.addEventListener('change', function () {
    if (consent.checked && errorBox.textContent === msg('consent')) clearError();
  });

  var timer = null;
  function reloadSoon(delay) {
    clearTimeout(timer);
    // Une réponse encore en route pour l'ancien montant ne doit plus rien afficher.
    state.seq++;
    state.hosted = null;
    timer = setTimeout(load, delay);
  }

  var radios = document.querySelectorAll('input[name="plan"]');
  for (var i = 0; i < radios.length; i++) {
    radios[i].addEventListener('change', function () {
      amountBox.hidden = plan() !== 'jadore';
      if (!amountBox.hidden) euros.focus();
      preview();
      reloadSoon(0);
    });
  }
  euros.addEventListener('input', function () {
    preview();
    reloadSoon(800);
  });

  codeBtn.addEventListener('click', function () {
    if (!state.actions) return;
    codeMsg.className = 'pay-code-msg';
    if (state.code) {
      state.actions.removePromotionCode().then(function () {
        state.code = null;
        codeInput.disabled = false;
        codeInput.value = '';
        codeBtn.textContent = applyLabel;
        codeMsg.textContent = '';
      });
      return;
    }
    var code = codeInput.value.trim();
    if (!code) return;
    codeBtn.disabled = true;
    state.actions.applyPromotionCode(code).then(function (res) {
      codeBtn.disabled = false;
      if (res && res.type === 'error') {
        codeMsg.textContent = msg('code-bad');
        codeMsg.classList.add('is-bad');
        return;
      }
      state.code = code;
      codeInput.disabled = true;
      codeBtn.textContent = msg('remove');
      codeMsg.textContent = msg('code-ok');
      codeMsg.classList.add('is-ok');
      if (res && res.session) fromSession(res.session);
    }, function () {
      codeBtn.disabled = false;
      codeMsg.textContent = msg('code-bad');
      codeMsg.classList.add('is-bad');
    });
  });
  codeInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); codeBtn.click(); }
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (state.busy) return;
    clearError();
    if (state.hosted) { location.assign(state.hosted); return; }
    if (!state.actions) return;
    if (!state.cardOpen) { openCard(); return; }
    var address = email.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      email.setAttribute('aria-invalid', 'true');
      showError(msg('email'));
      email.focus();
      return;
    }
    email.setAttribute('aria-invalid', 'false');
    if (!consent.checked) {
      showError(msg('consent'));
      consent.focus();
      return;
    }
    state.busy = true;
    submit.disabled = true;
    var label = submit.innerHTML;
    submit.textContent = msg('busy');
    var done = function (text) {
      state.busy = false;
      submit.disabled = false;
      submit.innerHTML = label;
      if (text) showError(text);
    };
    state.actions.updateEmail(address).then(function (res) {
      if (res && res.type === 'error') {
        email.setAttribute('aria-invalid', 'true');
        done(msg('email'));
        return;
      }
      // Paiement accepté : Stripe redirige vers /user/billing/paid (lien d'inscription). Sinon, message d'erreur.
      return state.actions.confirm().then(function (r) {
        if (r && r.type === 'error') done((r.error && r.error.message) || msg('fail'));
      });
    }).catch(function () { done(msg('fail')); });
  });

  /*
   * Saisie de l'e-mail : après le « @ », propose les domaines courants (gmail.com, outlook.com, orange.fr…).
   * Liste déroulante aux couleurs du site (combobox ARIA) : flèches, Entrée ou Tab pour choisir, Échap pour fermer.
   */
  var DOMAINS = ['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'live.com', 'outlook.fr', 'hotmail.fr', 'yahoo.fr', 'live.fr', 'orange.fr', 'free.fr', 'sfr.fr', 'laposte.net', 'wanadoo.fr', 'bbox.fr', 'proton.me', 'protonmail.com', 'me.com', 'msn.com', 'aol.com', 'gmx.com', 'gmx.de', 'gmx.net', 'web.de', 't-online.de', 'bluewin.ch', 'yandex.ru', 'mail.ru', 'qq.com', '163.com', 'naver.com'];
  var suggest = document.createElement('ul');
  suggest.id = 'pay-email-list';
  suggest.className = 'pay-suggest';
  suggest.setAttribute('role', 'listbox');
  suggest.hidden = true;
  var emailWrap = document.createElement('div');
  emailWrap.className = 'pay-email-wrap';
  email.parentNode.insertBefore(emailWrap, email);
  emailWrap.appendChild(email);
  emailWrap.appendChild(suggest);
  email.setAttribute('role', 'combobox');
  email.setAttribute('aria-autocomplete', 'list');
  email.setAttribute('aria-controls', suggest.id);
  email.setAttribute('aria-expanded', 'false');
  var active = -1;

  function closeSuggest() {
    suggest.hidden = true;
    suggest.innerHTML = '';
    active = -1;
    email.setAttribute('aria-expanded', 'false');
    email.removeAttribute('aria-activedescendant');
  }

  function highlight(i) {
    var items = suggest.children;
    if (!items.length) return;
    active = (i + items.length) % items.length;
    for (var k = 0; k < items.length; k++) items[k].setAttribute('aria-selected', k === active ? 'true' : 'false');
    email.setAttribute('aria-activedescendant', items[active].id);
  }

  function pick(value) {
    email.value = value;
    email.setAttribute('aria-invalid', 'false');
    closeSuggest();
    email.focus();
  }

  function openSuggest() {
    var v = email.value.trim();
    var at = v.indexOf('@');
    if (at < 1 || at !== v.lastIndexOf('@')) return closeSuggest();
    var local = v.slice(0, at);
    var typed = v.slice(at + 1).toLowerCase();
    var list = DOMAINS.filter(function (d) { return d.indexOf(typed) === 0 && d !== typed; }).slice(0, 6);
    if (!list.length) return closeSuggest();
    suggest.innerHTML = '';
    list.forEach(function (d, i) {
      var li = document.createElement('li');
      li.id = 'pay-email-opt-' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      var who = document.createElement('span');
      who.textContent = local + '@';
      var dom = document.createElement('strong');
      dom.textContent = d;
      li.appendChild(who);
      li.appendChild(dom);
      // mousedown : avant la perte du focus du champ (blur ferme la liste).
      li.addEventListener('mousedown', function (e) {
        e.preventDefault();
        pick(local + '@' + d);
      });
      suggest.appendChild(li);
    });
    active = -1;
    suggest.hidden = false;
    email.setAttribute('aria-expanded', 'true');
  }

  email.addEventListener('input', openSuggest);
  email.addEventListener('blur', closeSuggest);
  email.addEventListener('keydown', function (e) {
    if (suggest.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); highlight(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); highlight(active - 1); }
    else if (e.key === 'Escape') { e.preventDefault(); closeSuggest(); }
    else if ((e.key === 'Enter' || e.key === 'Tab') && active >= 0) {
      e.preventDefault();
      var li = suggest.children[active];
      pick(li.textContent);
    }
  });

  // Lien du site : ?euros=N choisit « Soutenir, J'adore » avec ce montant.
  var params = new URLSearchParams(location.search);
  var preset = params.get('euros');
  if (preset && /^\d{1,7}$/.test(preset)) {
    var jadore = document.querySelector('input[name="plan"][value="jadore"]');
    if (jadore) jadore.checked = true;
    euros.value = String(Math.max(MIN_EUROS, Number(preset)));
    amountBox.hidden = false;
  }
  preview();
  load();
})();
