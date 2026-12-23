// Logique pure du budget de performance (config/perf-budget.json) : comparaison des mesures aux seuils, à main, et
// cliquet des seuils. Testée par budget.test.mjs (node --test apps/native/scripts/perf/).

/**
 * Seuil d'une métrique : `max` (plus petit = mieux : tailles, temps, recompositions) ou `min` (plus grand = mieux :
 * images par seconde). Renvoie { kind, limit } ou null si la métrique n'a pas de seuil.
 */
export function thresholdOf(spec) {
  if (typeof spec?.max === 'number') return { kind: 'max', limit: spec.max };
  if (typeof spec?.min === 'number') return { kind: 'min', limit: spec.min };
  return null;
}

/**
 * Seuils relâchés entre deux versions du budget : métrique retirée, `max` relevé, `min` abaissé, sens changé.
 * Un seuil ne peut que se resserrer (même principe que scripts/arch/ratchet-shrink-only.mjs pour baselines.json).
 */
export function findBudgetLoosening(before, after) {
  const violations = [];
  const [m0, m1] = [before?.machine, after?.machine];
  if (m1 && (!m0 || m1.metric !== m0.metric || m1.reference < m0.reference || m1.maxFactor > m0.maxFactor)) {
    violations.push(`machine : tolérance aux machines lentes ajoutée ou élargie (jusqu'à × ${m1.maxFactor})`);
  }
  const b = before?.metrics ?? {};
  const a = after?.metrics ?? {};
  for (const [name, spec] of Object.entries(b)) {
    const old = thresholdOf(spec);
    if (!old) continue;
    const now = thresholdOf(a[name]);
    if (!now) {
      violations.push(`${name} : seuil supprimé (était ${old.kind} ${old.limit})`);
    } else if (now.kind !== old.kind) {
      violations.push(`${name} : sens du seuil changé (${old.kind} → ${now.kind})`);
    } else if (old.kind === 'max' && now.limit > old.limit) {
      violations.push(`${name} : max relevé de ${old.limit} à ${now.limit}`);
    } else if (old.kind === 'min' && now.limit < old.limit) {
      violations.push(`${name} : min abaissé de ${old.limit} à ${now.limit}`);
    }
  }
  return violations;
}

/** Valeur dans l'unité de la métrique, lisible (octets → Mo, ms, nombres). */
export function formatValue(value, unit) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  switch (unit) {
    case 'octets':
      return `${(value / 1e6).toFixed(2)} Mo`;
    case 'Mo':
      return `${value.toFixed(0)} Mo`;
    case 'ms':
      return `${value.toFixed(value < 20 ? 1 : 0)} ms`;
    case '%':
      return `${value.toFixed(0)} %`;
    case 'i/s':
      return `${value.toFixed(1)} i/s`;
    default:
      return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
}

/**
 * Lenteur de la machine de mesure (1 = machine de référence). Les runners de la CI n'ont pas tous le même processeur :
 * le même code y prend jusqu'à 50 % de temps en plus. `budget.machine` nomme une mesure qui ne dépend pas de notre code
 * (libmpv qui décode sans rendu) et sa valeur sur la machine de référence. Jamais sous 1, plafonné par `maxFactor`.
 */
export function machineFactor(budget, results) {
  const machine = budget.machine;
  const value = results[machine?.metric];
  if (!machine || typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.min(Math.max(value / machine.reference, 1), machine.maxFactor);
}

/**
 * Évalue les mesures contre le budget. Renvoie une ligne par métrique du budget :
 * { name, label, unit, value, limit, kind, main, delta (fraction vs main), status: 'ok' | 'dépassé' | 'absent',
 *   suggestion (seuil resserré proposé quand la mesure est loin sous le seuil) }.
 * Les durées (unité ms) ont leur seuil multiplié par `machineFactor` ; tailles, mémoire et recompositions, jamais.
 */
export function evaluate(budget, results, main = {}) {
  const rows = [];
  const slowness = machineFactor(budget, results);
  for (const [name, spec] of Object.entries(budget.metrics ?? {})) {
    const t = thresholdOf(spec);
    if (t?.kind === 'max' && spec.unit === 'ms') t.limit *= slowness;
    const value = results[name];
    const ref = main?.[name];
    const row = {
      name,
      label: spec.label ?? name,
      unit: spec.unit ?? '',
      value,
      kind: t?.kind,
      limit: t?.limit,
      main: typeof ref === 'number' ? ref : undefined,
      delta: typeof ref === 'number' && ref !== 0 && typeof value === 'number' ? (value - ref) / ref : undefined,
      status: 'ok',
      suggestion: undefined,
    };
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      row.status = spec.optional ? 'ok' : 'absent';
    } else if (t && ((t.kind === 'max' && value > t.limit) || (t.kind === 'min' && value < t.limit))) {
      row.status = 'dépassé';
    } else if (t) {
      // Marge de la métrique (bruit attendu) : au-delà de 2 marges sous le seuil, on propose de le resserrer.
      const margin = spec.margin ?? 0.1;
      const proposed = t.kind === 'max' ? value * (1 + margin) : value * (1 - margin);
      const roomy = t.kind === 'max' ? proposed * (1 + margin) < t.limit : proposed * (1 - margin) > t.limit;
      if (roomy && slowness === 1) row.suggestion = roundLike(proposed, spec.unit);
    }
    rows.push(row);
  }
  return rows;
}

/** Arrondi lisible d'un seuil proposé (octets au Ko près, ms à l'unité, le reste au centième). */
export function roundLike(value, unit) {
  // Le epsilon absorbe les erreurs d'arrondi flottant (50 × 1,1 = 55,000…01 doit donner 55).
  if (unit === 'octets') return Math.ceil(value / 1000 - 1e-9) * 1000;
  if (unit === 'ms' || unit === 'Mo' || unit === '%') return Math.ceil(value - 1e-9);
  return Math.round(value * 100) / 100;
}

/** Tableau Markdown du résumé de job ($GITHUB_STEP_SUMMARY). */
export function toMarkdown(rows, { mainAvailable }) {
  const icon = { ok: '✅', dépassé: '❌', absent: '⚠️' };
  const lines = [
    '| | Mesure | Valeur | Seuil | main | Écart |',
    '|---|---|---:|---:|---:|---:|',
  ];
  for (const r of rows) {
    const limit = r.limit === undefined ? '—' : `${r.kind === 'max' ? '≤' : '≥'} ${formatValue(r.limit, r.unit)}`;
    const delta = r.delta === undefined ? '—' : `${r.delta > 0 ? '+' : ''}${(r.delta * 100).toFixed(1)} %`;
    const hint = r.suggestion !== undefined ? ` (resserrable à ${formatValue(r.suggestion, r.unit)})` : '';
    lines.push(`| ${icon[r.status]} | ${r.label} \`${r.name}\` | ${formatValue(r.value, r.unit)} | ${limit}${hint} | ${formatValue(r.main, r.unit)} | ${delta} |`);
  }
  if (!mainAvailable) lines.push('', '_Pas encore de mesures de main en cache : colonne « main » vide._');
  return lines.join('\n') + '\n';
}
