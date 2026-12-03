/**
 * Gabarit commun des e-mails transactionnels (LAST-1744) : bandeau d'affiches avec le logo, titre, encart (clé),
 * bouton, étapes, puis les mentions. HTML en tableaux et styles en ligne pour Gmail, Outlook et Apple Mail, fond
 * sombre déclaré (pas d'inversion en mode sombre). Les images sont servies par le site public.
 */

/** Images du gabarit, servies par le site (apps/site/public/assets/email/). */
const ASSETS = 'https://laststream.app/assets/email';

const FONT = "'Inter',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'SF Mono',Menlo,Consolas,'Courier New',monospace";
const INK = '#f4f2f7';
const MUTED = '#b3afc0';
const FAINT = '#8a8598';
const LABEL = '#6f6a80';
const ACCENT = '#ff6d4d';

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export interface BrandedEmail {
  lang: string;
  /** Texte d'aperçu affiché après l'objet dans la boîte de réception. */
  preheader: string;
  eyebrow: string;
  title: string;
  /** Seconde ligne du titre, en couleur. */
  titleAccent?: string;
  intro: string;
  /** Encart mis en avant (la clé d'invitation). */
  highlight?: { label: string; value: string; note?: string };
  button: { label: string; href: string };
  steps?: { heading: string; items: Array<{ title: string; text: string }> };
  /** Lien de secours sous le bouton. */
  fallback: { label: string; href: string };
  /** Mentions de bas de page, en petit (texte brut). */
  notes: string[];
}

const p = (style: string, html: string): string => `<p style="margin:0;font-family:${FONT};${style}">${html}</p>`;

const spacer = (h: number): string =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="${h}" style="height:${h}px;line-height:${h}px;font-size:0">&nbsp;</td></tr></table>`;

function button(label: string, href: string): string {
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center"><tr>' +
    '<td align="center" bgcolor="#ff5a36" style="border-radius:999px;background:#ff5a36;background-image:linear-gradient(100deg,#ff5a36,#ff6d4d 40%,#ff5c8a)">' +
    `<a href="${escapeHtml(href)}" style="display:inline-block;padding:16px 36px;font-family:${FONT};font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px">${escapeHtml(label)}&nbsp;&nbsp;&#8594;</a>` +
    '</td></tr></table>'
  );
}

function step(n: number, title: string, text: string): string {
  return (
    `<tr><td valign="top" width="44" style="width:44px;padding:0 0 18px">` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" valign="middle" width="30" height="30" bgcolor="#2a1a1a" style="width:30px;height:30px;border-radius:15px;background:#2a1a1a;border:1px solid #ff5a36;font-family:${FONT};font-size:14px;font-weight:800;color:${ACCENT}">${n}</td></tr></table></td>` +
    `<td valign="top" style="padding:4px 0 18px;font-family:${FONT};font-size:15px;line-height:1.5;color:${MUTED}"><b style="color:${INK}">${escapeHtml(title)}</b><br>${escapeHtml(text)}</td></tr>`
  );
}

/** Rend l'e-mail en HTML complet (document autonome). */
export function renderBrandedEmail(e: BrandedEmail): string {
  const title =
    escapeHtml(e.title) + (e.titleAccent === undefined ? '' : `<br><span style="color:${ACCENT}">${escapeHtml(e.titleAccent)}</span>`);
  const highlight =
    e.highlight === undefined
      ? ''
      : '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
        '<td align="center" bgcolor="#0c0b11" style="background:#0c0b11;border:1px solid #3a2a2e;border-radius:16px;padding:22px 12px">' +
        p(`font-size:11px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${LABEL}`, escapeHtml(e.highlight.label)) +
        `<p class="ls-key" style="margin:6px 0 0;font-family:${MONO};font-size:28px;font-weight:700;letter-spacing:4px;color:#ffffff">${escapeHtml(e.highlight.value)}</p>` +
        (e.highlight.note === undefined ? '' : p(`font-size:13px;line-height:1.5;color:${MUTED};padding:8px 0 0`, escapeHtml(e.highlight.note))) +
        '</td></tr></table>' +
        spacer(26);
  const steps =
    e.steps === undefined
      ? ''
      : spacer(34) +
        p(`font-size:12px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${LABEL}`, escapeHtml(e.steps.heading)) +
        spacer(18) +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
        e.steps.items.map((s, i) => step(i + 1, s.title, s.text)).join('') +
        '</table>';
  const notes = e.notes.map((n) => p(`font-size:12px;line-height:1.6;color:${FAINT};padding:0 0 8px`, escapeHtml(n))).join('');
  return (
    `<!doctype html><html lang="${escapeHtml(e.lang)}"><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark">' +
    '<title>Laststream</title>' +
    '<style>@media (max-width:600px){.ls-card{width:100%!important}.ls-px{padding-left:22px!important;padding-right:22px!important}' +
    '.ls-key{font-size:20px!important;letter-spacing:2px!important}.ls-h1{font-size:28px!important}}</style></head>' +
    '<body style="margin:0;padding:0;background:#0c0b11">' +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#0c0b11">${escapeHtml(e.preheader)}${'&#8199;&#847;'.repeat(40)}</div>` +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0c0b11" style="background:#0c0b11"><tr><td align="center" style="padding:28px 12px">' +
    '<table role="presentation" class="ls-card" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#13111a" style="width:600px;background:#13111a;border:1px solid #2e2a3b;border-radius:24px;overflow:hidden">' +
    `<tr><td bgcolor="#0c0b11" style="padding:0;font-size:0;line-height:0;background:#0c0b11"><img src="${ASSETS}/hero.jpg" width="600" alt="Laststream" style="display:block;width:100%;max-width:600px;height:auto;border:0;color:${INK};font-family:${FONT};font-size:24px;font-weight:800"></td></tr>` +
    '<tr><td class="ls-px" style="padding:30px 44px 0">' +
    p(`font-size:12px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${ACCENT}`, escapeHtml(e.eyebrow)) +
    `<h1 class="ls-h1" style="margin:10px 0 14px;font-family:${FONT};font-size:34px;line-height:1.1;font-weight:800;letter-spacing:-0.8px;color:${INK}">${title}</h1>` +
    p(`font-size:16px;line-height:1.6;color:${MUTED}`, escapeHtml(e.intro)) +
    spacer(28) +
    highlight +
    button(e.button.label, e.button.href) +
    steps +
    '</td></tr>' +
    `<tr><td class="ls-px" style="padding:20px 44px 26px;border-top:1px solid #241f30">` +
    p(
      `font-size:13px;line-height:1.6;color:${FAINT};padding:0 0 14px`,
      `${escapeHtml(e.fallback.label)} <a href="${escapeHtml(e.fallback.href)}" style="color:${ACCENT};word-break:break-all">${escapeHtml(e.fallback.href)}</a>`,
    ) +
    notes +
    p(`font-size:12px;line-height:1.6;color:${FAINT};padding:6px 0 0`, `<a href="https://laststream.app" style="color:${MUTED};text-decoration:none">laststream.app</a> · AGPL-3.0`) +
    '</td></tr></table></td></tr></table></body></html>'
  );
}
