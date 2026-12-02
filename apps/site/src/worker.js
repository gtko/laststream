// Site statique (Workers Assets). www.laststream.app -> 301 vers la racine, avant tout autre traitement.
// Routes dynamiques : /api/<plateforme> -> latest.json de l'app (même origine, pas de CORS). Android : flux de l'APK ;
// Windows, Mac, Linux : flux de l'app Tauri (app.laststream.app/app/tauri/<plateforme>/latest.json, servi par laststream-edge).
const ROOT = 'https://laststream.app';
const BASE = 'https://app.laststream.app/app/';
export const PLATFORMS = {
  '/api/android': 'android',
  '/api/windows': 'tauri/windows-x86_64',
  '/api/macos-aarch64': 'tauri/macos-aarch64',
  '/api/macos-x86_64': 'tauri/macos-x86_64',
  '/api/linux': 'tauri/linux-x86_64',
};
// Tarifs masqués pour l'instant (LAST-1710) : la page de paiement renvoie vers la section tarif (« Bientôt »).
// Pour rouvrir le paiement : passer à false ici et retirer data-tarifs="bientot" de <body> dans index.html et en/index.html.
export const TARIFS_BIENTOT = true;
const PAYMENT_PAGE = /^\/(?:paiement|([a-z]{2,3}(?:-[A-Za-z]{2})?)\/payment)\/?(?:index\.html)?$/;

/** Accueil (section tarif) à servir à la place de la page de paiement, ou null si ce n'est pas elle. */
export function paymentRedirect(pathname) {
  const m = PAYMENT_PAGE.exec(pathname);
  if (!m) return null;
  return (m[1] ? '/' + m[1] + '/' : '/') + '#tarif';
}

// APK Android : publié sur chaque release GitHub du dépôt (workflow Release), plus sur app.laststream.app.
const GITHUB_RELEASES = 'https://github.com/gtko/laststream/releases/download/';

/** Adresse de téléchargement admise pour la plateforme : app.laststream.app, ou release GitHub pour l'APK Android. */
export function allowedUrl(platform, url) {
  if (typeof url !== 'string' || url.includes('..')) return false;
  if (url.startsWith(BASE + platform + '/')) return true;
  return platform === 'android' && url.startsWith(GITHUB_RELEASES) && url.endsWith('.apk');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === 'www.laststream.app') {
      return new Response(null, { status: 301, headers: { Location: ROOT + url.pathname + url.search } });
    }
    if (TARIFS_BIENTOT) {
      const to = paymentRedirect(url.pathname);
      if (to) return new Response(null, { status: 302, headers: { Location: to, 'cache-control': 'no-store' } });
    }
    const platform = PLATFORMS[url.pathname];
    if (platform) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method Not Allowed', { status: 405 });
      try {
        const r = await env.APP.fetch(BASE + platform + '/latest.json');
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        const out = { versionName: j.versionName, size: j.size, url: j.url, sha256: j.sha256, notes: j.notes };
        if (!allowedUrl(platform, out.url)) throw new Error('url');
        return Response.json(out, { headers: { 'cache-control': 'public, max-age=300' } });
      } catch {
        return Response.json({ error: 'unavailable' }, { status: 502, headers: { 'cache-control': 'no-store' } });
      }
    }
    const res = await env.ASSETS.fetch(request);
    // Polices : lisibles par le formulaire de paiement Stripe (iframe js.stripe.com) de /paiement/.
    if (url.pathname.startsWith('/assets/fonts/') && res.ok) {
      const out = new Response(res.body, res);
      out.headers.set('Access-Control-Allow-Origin', '*');
      return out;
    }
    return res;
  },
};
