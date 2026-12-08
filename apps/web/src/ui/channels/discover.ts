/* « Mes chaînes » : recherche de chaînes par leur nom et découverte (thèmes YouTube, lives Twitch en français), suivi
 * d'un clic. Données : lt/channels/search et lt/channels/browse (gratuits, voir services/core/src/lt/channels.ts). */
import {
  browseChannels, followChannel, getChannels, MAX_CHANNELS, rememberAvatars, searchChannels, unfollowChannel, YT_THEMES,
  type ChannelHit, type ChannelPlatform,
} from '../../data/channels';
import { N_, t as tr } from '../../i18n';
import { esc } from '../util.js';
import { avatarHTML } from './cards.js';

const THEME_LABELS: Record<(typeof YT_THEMES)[number], string> = {
  sciences: N_('Sciences'), jeux: N_('Jeux vidéo'), humour: N_('Humour'), cuisine: N_('Cuisine'), tech: N_('Tech'),
  histoire: N_('Histoire'), cinema: N_('Cinéma'), musique: N_('Musique'), actu: N_('Actualité'), sport: N_('Sport'),
};

/** Délai de frappe avant de lancer la recherche (ms). */
export const TYPE_DELAY_MS = 350;

/** Une adresse, un @pseudo ou un identifiant UC… se suit directement ; le reste est une recherche par nom. */
export const looksLikeLink = (q: string): boolean => /[/.]|^@/.test(q.trim()) || /^UC[A-Za-z0-9_-]{22}$/.test(q.trim());

/** Carte d'une chaîne trouvée : image, nom, abonnés ou jeu, bouton Suivre (ou Suivie, qui retire). */
export function hitHTML(h: ChannelHit, followed: Set<string>): string {
  const on = followed.has(h.platform + ':' + h.id);
  return '<div class="ch-hit"><span class="ch-hit-ava' + (h.live ? ' is-live' : '') + '">' + avatarHTML(h.id, h.name, 'ch-ava ch-ava-xl') + '</span>' +
    (h.live ? '<span class="ch-hit-live">' + tr('EN DIRECT') + '</span>' : '') +
    '<strong class="ch-hit-n">' + esc(h.name) + '</strong><span class="ch-hint ch-hit-m">' + esc(h.meta || (h.platform === 'yt' ? 'YouTube' : 'Twitch')) + '</span>' +
    '<button type="button" class="btn btn-sm ' + (on ? 'btn-ghost is-on' : 'btn-primary') + '" data-ch-follow="' + h.platform + ':' + esc(h.id) + '" aria-pressed="' + on + '" aria-label="' +
    esc(on ? tr('Ne plus suivre {name}', { name: h.name }) : tr('Suivre {name}', { name: h.name })) + '">' + (on ? '✓ ' + tr('Suivie') : tr('Suivre')) + '</button></div>';
}

export interface DiscoverHost {
  /** Où chercher #ch-results et #ch-q. */
  root: () => ParentNode;
  tab: () => ChannelPlatform;
  /** Après un suivi : message à afficher et élément à focaliser une fois la page repeinte. */
  followed: (msg: string, err: boolean, focusSel: string) => void;
  /** Erreur d'écriture des chaînes suivies. */
  failed: (err: unknown) => void;
}

/** État de la recherche (`q` vide : découverte) et rendu de la zone #ch-results. */
export class Discover {
  q = '';
  theme: string = YT_THEMES[0];
  /** null : chargement en cours. */
  hits: ChannelHit[] | null = null;
  twitch = true;
  failed = false;
  private key = '';
  private token = 0;
  private timer = 0;

  constructor(private readonly host: DiscoverHost) {}

  private bodyHTML(followed: Set<string>): string {
    if (this.host.tab() === 'tw' && !this.twitch) return '<p class="ch-msg">' + tr('La recherche Twitch n’est pas encore disponible sur ce serveur. Tape le nom exact du streamer puis Entrée pour le suivre.') + '</p>';
    if (this.failed) return '<p class="ch-msg is-err">' + tr('La recherche ne répond pas pour le moment. Réessaie dans un instant, ou colle le lien de la chaîne.') + '</p>';
    if (this.hits === null) return '<div class="ch-hits" aria-busy="true">' + '<span class="ch-hit sk"></span>'.repeat(8) + '</div>';
    if (!this.hits.length) return '<p class="ch-msg">' + (this.q ? tr('Aucune chaîne trouvée. Essaie un autre nom, ou colle son lien.') : tr('Rien à montrer pour le moment.')) + '</p>';
    return '<div class="ch-hits" data-nav>' + this.hits.map((h) => hitHTML(h, followed)).join('') + '</div>';
  }

  /** Résultats de la recherche, sinon la découverte (thèmes YouTube, lives Twitch en français). */
  html(): string {
    const yt = this.host.tab() === 'yt';
    const followed = new Set(getChannels().map((c) => c.p + ':' + c.id));
    const title = this.q ? tr('Résultats pour « {q} »', { q: this.q }) : yt ? tr('À découvrir') : tr('En direct en français');
    const chips = !this.q && yt
      ? '<div class="ch-tabs ch-themes" role="tablist" aria-label="' + esc(tr('Thèmes')) + '">' + YT_THEMES.map((id) => '<button type="button" class="ch-tab" role="tab" data-ch-theme="' + id + '" aria-selected="' + (this.theme === id) + '">' + tr(THEME_LABELS[id]) + '</button>').join('') + '</div>'
      : '';
    return '<div class="ch-disc-head"><h3>' + esc(title) + '</h3>' + (this.q ? '<button type="button" class="btn btn-ghost btn-sm" data-ch-clear>' + tr('Effacer') + '</button>' : '') + '</div>' +
      chips + this.bodyHTML(followed);
  }

  paint(): void {
    const slot = this.host.root().querySelector('#ch-results');
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, discover.ts)
    if (slot) slot.innerHTML = this.html();
  }

  /** Charge les chaînes à montrer (recherche `q`, sinon découverte), une seule fois par clé sauf `force`. */
  load(force = false): Promise<void> {
    const p = this.host.tab();
    const key = p + '|' + (this.q ? 'q:' + this.q.toLowerCase() : p === 'yt' ? 't:' + this.theme : 'live');
    if (!force && key === this.key && this.hits !== null && !this.failed) { this.paint(); return Promise.resolve(); }
    this.key = key;
    this.hits = null;
    this.failed = false;
    this.paint();
    const mine = ++this.token;
    return (this.q ? searchChannels(this.q, p) : browseChannels(p, this.theme)).then((r) => {
      if (mine !== this.token) return;
      this.hits = r.hits;
      this.twitch = r.twitch;
      this.paint();
    }, () => {
      if (mine !== this.token) return;
      this.failed = true;
      this.paint();
    });
  }

  /** Nouvelle saisie : recherche à partir de 2 lettres, découverte en dessous ; un lien ne déclenche rien. */
  setQuery(raw: string): void {
    const q = raw.trim();
    if (looksLikeLink(q)) return;
    const next = q.length >= 2 ? q : '';
    if (next === this.q) return;
    this.q = next;
    void this.load();
  }

  /** Saisie au clavier : la recherche part après une courte pause. */
  type(value: string): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.setQuery(value), TYPE_DELAY_MS);
  }

  /** Entrée dans le champ : vrai si c'est une recherche (sinon l'appelant suit la chaîne directement). */
  submit(value: string): boolean {
    window.clearTimeout(this.timer);
    // Un lien, un @pseudo, ou un nom Twitch exact quand la recherche Twitch n'est pas disponible : suivi direct.
    if (looksLikeLink(value) || (this.host.tab() === 'tw' && !this.twitch)) return false;
    this.q = '';
    this.setQuery(value);
    return true;
  }

  /** Changement d'onglet YouTube / Twitch : retour à la découverte. */
  reset(): void {
    this.q = '';
    void this.load();
  }

  async toggleFollow(key: string): Promise<void> {
    const [p, id = ''] = key.split(':');
    const plat: ChannelPlatform = p === 'tw' ? 'tw' : 'yt';
    if (getChannels().some((c) => c.p === plat && c.id === id)) { await unfollowChannel(plat, id); return; }
    const h = (this.hits ?? []).find((x) => x.platform === plat && x.id === id);
    if (!h) return;
    rememberAvatars([h]);
    const ok = await followChannel({ p: plat, id: h.id, n: h.name });
    this.host.followed(ok ? tr('{name} est suivie.', { name: h.name }) : tr('Tu suis déjà {n} chaînes, le maximum.', { n: MAX_CHANNELS }), !ok,
      '[data-ch-follow="' + key.replace(/"/g, '') + '"]');
  }

  /** Clics de la zone (thème, effacer, suivre) ; faux si le clic ne la concerne pas. */
  click(t: Element): boolean {
    const theme = t.closest('[data-ch-theme]');
    if (theme) {
      this.theme = theme.getAttribute('data-ch-theme') || YT_THEMES[0];
      void this.load();
      this.host.root().querySelector<HTMLElement>('[data-ch-theme="' + this.theme + '"]')?.focus({ preventScroll: true });
      return true;
    }
    if (t.closest('[data-ch-clear]')) {
      const q = this.host.root().querySelector('#ch-q');
      if (q instanceof HTMLInputElement) { q.value = ''; q.focus(); }
      this.reset();
      return true;
    }
    const fol = t.closest('[data-ch-follow]');
    if (!fol) return false;
    void this.toggleFollow(fol.getAttribute('data-ch-follow') || '').catch((err: unknown) => this.host.failed(err));
    return true;
  }

  /** Page quittée : plus de recherche en vol ni de minuterie. */
  stop(): void {
    window.clearTimeout(this.timer);
    this.token++;
  }
}
