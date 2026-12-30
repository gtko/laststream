(function () {
  'use strict';
  if (window.__lsShell) return;
  var top = window.self === window.top;
  var listeners = [];
  var internals = function () { return window.__TAURI_INTERNALS__; };
  var pending = [];
  var flushTimer = null;
  function post(text) {
    var ipc = internals();
    if (!ipc || typeof ipc.invoke !== 'function') {
      pending.push(text);
      if (!flushTimer) flushTimer = setInterval(flush, 20);
      return;
    }
    ipc.invoke('shell_post', { message: text }).catch(function () {});
  }
  function flush() {
    var ipc = internals();
    if (!ipc || typeof ipc.invoke !== 'function') return;
    clearInterval(flushTimer);
    flushTimer = null;
    var queue = pending;
    pending = [];
    queue.forEach(post);
  }

  Object.defineProperty(window, '__lsShell', {
    value: Object.freeze({
      deliver: function (json) {
        var ev = { data: json };
        listeners.slice().forEach(function (fn) { try { fn(ev); } catch (e) {} });
      },
    }),
  });

  var nativeWebview = window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function' ? window.chrome.webview : null;
  var nativePost = nativeWebview ? nativeWebview.postMessage.bind(nativeWebview) : null;
  function isTauriIpc(text) {
    if (text.indexOf('"cmd"') < 0 || text.indexOf('"callback"') < 0) return false;
    try { var o = JSON.parse(text); return !!o && typeof o === 'object' && typeof o.cmd === 'string' && 'callback' in o; } catch (e) { return false; }
  }

  var webview = {
    postMessage: function (message) {
      var text = typeof message === 'string' ? message : JSON.stringify(message);
      if (nativePost && isTauriIpc(text)) { nativePost(message); return; }
      post(text);
    },
    addEventListener: function (type, fn) { if (type === 'message' && typeof fn === 'function' && listeners.indexOf(fn) < 0) listeners.push(fn); },
    removeEventListener: function (type, fn) { var i = listeners.indexOf(fn); if (type === 'message' && i >= 0) listeners.splice(i, 1); },
  };
  if (!window.chrome) window.chrome = {};
  try { window.chrome.webview = webview; } catch (e) {}
  if (window.chrome.webview !== webview) {
    try { Object.defineProperty(window.chrome, 'webview', { value: webview, configurable: true, writable: true, enumerable: true }); } catch (e) {}
  }
  if (window.chrome.webview !== webview) {
    var copy = {};
    for (var key in window.chrome) { if (key !== 'webview') { try { copy[key] = window.chrome[key]; } catch (e) {} } }
    copy.webview = webview;
    try { Object.defineProperty(window, 'chrome', { value: copy, configurable: true, writable: true }); } catch (e) { try { window.chrome = copy; } catch (e2) {} }
  }

  if (top) {
    window.qt = { webChannelTransport: { send: webview.postMessage } };
    webview.addEventListener('message', function (ev) {
      var t = window.qt && window.qt.webChannelTransport;
      if (t && typeof t.onmessage === 'function') t.onmessage(ev);
    });
  }

  var shiftPass = function (ev) { if (ev.shiftKey) ev.stopImmediatePropagation(); };
  window.addEventListener('contextmenu', shiftPass, true);
  window.addEventListener('mouseup', function (ev) { if (ev.button === 2) shiftPass(ev); }, true);

  window.addEventListener('click', function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href.indexOf('data:application/octet-stream;charset=utf-8;base64,') === 0 || /^vlc:/i.test(href)) {
      ev.preventDefault();
      post(JSON.stringify({ id: 1, args: ['play-external', href] }));
    }
  }, true);

  function localSignal(name, payload) {
    window.__lsShell.deliver(JSON.stringify({ id: 1, object: 'transport', type: 1, args: [name, payload] }));
  }
  if (top) {
    document.addEventListener('fullscreenchange', function () {
      localSignal('win-set-visibility', { fullscreen: !!document.fullscreenElement });
    });
    var MEDIA_KEYS = { MediaPlayPause: 'play-pause', MediaPlay: 'play-pause', MediaPause: 'play-pause', MediaTrackNext: 'next-track', MediaTrackPrevious: 'previous-track' };
    window.addEventListener('keydown', function (ev) {
      var action = MEDIA_KEYS[ev.key];
      if (action) { ev.preventDefault(); localSignal('media-key', action); }
    }, true);
  }

  window.alert = function () {};
  window.confirm = function () { return false; };
  window.prompt = function () { return null; };

  window.addEventListener('load', function () {
    if (top && typeof window.initShellComm === 'function') { try { window.initShellComm(); } catch (e) {} }
  });
})();
