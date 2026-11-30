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
  var loadingHtml = mount.innerHTML;
  var applyLabel = codeBtn.textContent;

  var state = { seq: 0, stripe: null, pk: null, checkout: null, actions: null, payment: null, address: null, hosted: null, summary: null, code: null, busy: false };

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
    var s = state.summary;
    if (!s) return;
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
    state.payment = state.address = state.checkout = state.actions = state.hosted = null;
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
        if (typeof j.url === 'string' && /^https:\/\/checkout\.stripe\.com\//.test(j.url)) {
          // Page de paiement pas encore activée côté serveur : le bouton mène à la page Stripe hébergée.
          state.hosted = j.url;
          mount.hidden = true;
          email.closest('.pay-field').hidden = true;
          $('pay-promo').hidden = true;
          submit.disabled = false;
          return;
        }
        if (typeof j.clientSecret !== 'string' || typeof j.publishableKey !== 'string' || typeof window.Stripe !== 'function') throw new Error('load');
        state.summary = { today: j.today, yearly: j.yearly, currency: j.currency, trialDays: j.trialDays };
        render(j.today, j.yearly);
        if (!state.stripe || state.pk !== j.publishableKey) {
          state.stripe = window.Stripe(j.publishableKey, { locale: stripeLocale() });
          state.pk = j.publishableKey;
        }
        var checkout = state.stripe.initCheckout({ clientSecret: j.clientSecret, elementsOptions: appearance() });
        state.checkout = checkout;
        mount.innerHTML = '';
        state.payment = checkout.createPaymentElement({ layout: { type: 'tabs' } });
        state.payment.mount(mount);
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

  var timer = null;
  function reloadSoon(delay) {
    clearTimeout(timer);
    timer = setTimeout(load, delay);
  }

  var radios = document.querySelectorAll('input[name="plan"]');
  for (var i = 0; i < radios.length; i++) {
    radios[i].addEventListener('change', function () {
      amountBox.hidden = plan() !== 'jadore';
      if (!amountBox.hidden) euros.focus();
      reloadSoon(0);
    });
  }
  euros.addEventListener('input', function () { reloadSoon(800); });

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
    var address = email.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      email.setAttribute('aria-invalid', 'true');
      showError(msg('email'));
      email.focus();
      return;
    }
    email.setAttribute('aria-invalid', 'false');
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

  // Lien du site : ?euros=N choisit « Soutenir, J'adore » avec ce montant.
  var params = new URLSearchParams(location.search);
  var preset = params.get('euros');
  if (preset && /^\d{1,7}$/.test(preset)) {
    var jadore = document.querySelector('input[name="plan"][value="jadore"]');
    if (jadore) jadore.checked = true;
    euros.value = String(Math.max(MIN_EUROS, Number(preset)));
    amountBox.hidden = false;
  }
  load();
})();
