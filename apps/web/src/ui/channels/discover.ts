import {
  browseChannels, followChannel, getChannels, MAX_CHANNELS, rememberAvatars, searchChannels, unfollowChannel, YT_THEMES,
  type ChannelHit, type ChannelPlatform,
} from '../../data/channels';
import { N_, t as tr } from '../../i18n';
import { esc } from '../util';
import { avatarHTML } from './cards';

const THEME_LABELS: Record<(typeof YT_THEMES)[number], string> = {
  sciences: N_('Sciences'), jeux: N_('Jeux vidéo'), humour: N_('Humour'), cuisine: N_('Cuisine'), tech: N_('Tech'),
  histoire: N_('Histoire'), cinema: N_('Cinéma'), musique: N_('Musique'), actu: N_('Actualité'), sport: N_('Sport'),
};

export const TYPE_DELAY_MS = 350;

export const looksLikeLink = (q: string): boolean => /[/.]|^@/.test(q.trim()) || /^UC[A-Za-z0-9_-]{22}$/.test(q.trim());

export function hitHTML(h: ChannelHit, followed: Set<string>): string {
  const on = followed.has(h.platform + ':' + h.id);
  return '<div class="ch-hit"><span class="ch-hit-ava' + (h.live ? ' is-live' : '') + '">' + avatarHTML(h.id, h.name, 'ch-ava ch-ava-xl') + '</span>' +
    (h.live ? '<span class="ch-hit-live">' + tr('EN DIRECT') + '</span>' : '') +
    '<strong class="ch-hit-n">' + esc(h.name) + '</strong><span class="ch-hint ch-hit-m">' + esc(h.meta || (h.platform === 'yt' ? 'YouTube' : 'Twitch')) + '</span>' +
    '<button type="button" class="btn btn-sm ' + (on ? 'btn-ghost is-on' : 'btn-primary') + '" data-ch-follow="' + h.platform + ':' + esc(h.id) + '" aria-pressed="' + on + '" aria-label="' +
    esc(on ? tr('Ne plus suivre {name}', { name: h.name }) : tr('Suivre {name}', { name: h.name })) + '">' + (on ? '✓ ' + tr('Suivie') : tr('Suivre')) + '</button></div>';
}

export interface DiscoverHost {
  root: () => ParentNode;
  tab: () => ChannelPlatform;
  followed: (msg: string, err: boolean, focusSel: string) => void;
  failed: (err: unknown) => void;
}

export class Discover {
  q = '';
  theme: string = YT_THEMES[0];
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
    // eslint-disable-next-line laststream/no-html-sink
    if (slot) slot.innerHTML = this.html();
  }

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

  setQuery(raw: string): void {
    const q = raw.trim();
    if (looksLikeLink(q)) return;
    const next = q.length >= 2 ? q : '';
    if (next === this.q) return;
    this.q = next;
    void this.load();
  }

  type(value: string): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.setQuery(value), TYPE_DELAY_MS);
  }

  submit(value: string): boolean {
    window.clearTimeout(this.timer);
    if (looksLikeLink(value) || (this.host.tab() === 'tw' && !this.twitch)) return false;
    this.q = '';
    this.setQuery(value);
    return true;
  }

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

  stop(): void {
    window.clearTimeout(this.timer);
    this.token++;
  }
}
