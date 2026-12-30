import { elevationExpiresAt } from '../../data/adminApi';
import { fmtInt, formatCountdown, serviceStatusLabel } from '../../data/adminModel';
import { brandMark } from '../fragments';
import { esc } from '../util';
import { ICON } from './common';
import { GROUPS, sectionsOf } from './sections';
import { t } from '../../i18n';

interface ShellState { sec?: string; badges: Record<string, number | null | undefined>; status?: string | null }

const BADGE_OF: Record<string, string> = { inbox: 'todo', online: 'online', moderation: 'reports' };

export const badgeShown = (n: number) => Number.isFinite(n) && n > 0;

export function badgeHTML(key: string, n: number) {
  const shown = badgeShown(n);
  return '<span class="adm-nbadge" data-adm-badge="' + key + '"' + (shown ? '' : ' hidden') + '>' + (shown ? fmtInt(n) : '') + '</span>';
}

export function navHTML(S: ShellState) {
  return '<nav class="adm-nav" aria-label="' + t('Sections d’administration') + '">' + GROUPS.map((g) =>
    '<div class="adm-navg"><p class="adm-navg-t">' + esc(g.label) + '</p><ul>' + sectionsOf(g.id).map((s) => {
      const b = BADGE_OF[s.id];
      return '<li data-nav><button type="button" class="adm-navi" data-adm-sec="' + s.id + '"' + (s.id === S.sec ? ' aria-current="page"' : '') + '>' +
        ((ICON as Record<string, string>)[s.icon] || '') + '<span class="adm-navi-l">' + esc(s.label) + '</span>' + (b ? badgeHTML(b, S.badges[b] as number) : '') + '</button></li>';
    }).join('') + '</ul></div>').join('') + '</nav>';
}

const STATUS_CLASS: Record<string, string> = { ok: 'is-ok', degraded: 'is-warn', down: 'is-bad' };

export function statusHTML(status: string | null | undefined) {
  const cls = STATUS_CLASS[status as string] || 'is-unknown';
  const label = status == null ? t('Vérification…') : serviceStatusLabel(status);
  return '<span class="adm-status ' + cls + '" data-adm-status data-state="' + esc(String(status)) + '" role="status"><span class="adm-dot" aria-hidden="true"></span>' + esc(label) + '</span>';
}

export function elevationBoxHTML(expiresAt: number | null | undefined, now = Date.now()) {
  if (expiresAt == null) {
    return '<span class="adm-elev-box" data-adm-elev data-state="off"><button type="button" class="adm-elev is-off" data-adm-elevate title="' + t('Ressaisir ton mot de passe pour les actions sensibles (10 min)') + '">' +
      ICON.lock + t('Activer le mode élevé') + '</button></span>';
  }
  return '<span class="adm-elev-box" data-adm-elev data-state="on"><span class="adm-elev is-on" title="' + t('Les actions sensibles ne demandent pas ton mot de passe jusqu’à expiration') + '">' +
    ICON.lock + t('Mode élevé ·') + ' <span data-adm-elev-txt>' + formatCountdown(expiresAt - now) + '</span></span></span>';
}

export function topbarHTML(S: ShellState) {
  return '<header class="adm-top"><a class="adm-brand" href="#/" aria-label="' + t('Laststream : retour à l’accueil') + '">' + brandMark() +
    '<span class="wordmark">last<span class="wm-accent">stream</span></span></a><span class="adm-tag">' + t('Admin') + '</span>' +
    '<button type="button" class="adm-search" data-adm-palette aria-label="' + t('Rechercher dans l’administration') + '">' + ICON.search +
    '<span class="adm-search-t">' + t('Rechercher un compte, un salon, une action…') + '</span></button>' +
    '<div class="adm-top-r">' + statusHTML(S.status) + elevationBoxHTML(elevationExpiresAt()) + '</div></header>';
}

export function pageHTML(S: ShellState) {
  return '<div class="adm-shell">' + topbarHTML(S) + '<div class="adm-body">' + navHTML(S) +
    '<main class="adm-main" id="adm-main"><h1 class="sr-only" id="adm-title" tabindex="-1">' + t('Administration') + '</h1>' +
    '<section id="adm-content" class="adm-content" aria-live="polite"></section></main></div></div>';
}
