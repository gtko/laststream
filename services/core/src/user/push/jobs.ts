import type { PushRepo } from '../repo.js';
import { deliver, type PushConfig, type PushMessage, pushConfig, pushEnabled } from './send.js';
import type { RecapPushJob } from './store.js';

/**
 * Jobs d'envoi des notifications push (LAST-1701), lancés chaque heure (Workers : Cron Trigger PUSH_CRON ; Node : minuterie
 * du serveur). Chaque job décide seul s'il a quelque chose à faire à cette heure-ci ; il est rejouable sans doublon (les
 * envois sont réservés en base avant de partir, voir push/store.ts).
 *
 * Pour ajouter une notification (nouvel épisode, soirée…) : un sujet dans PUSH_TOPICS, une réservation en base qui renvoie
 * les profils et leurs appareils, et un job ici qui construit le message et appelle `deliver`.
 */

/** Cron horaire des jobs push (wrangler.jsonc, « triggers »). */
export const PUSH_CRON = '41 * * * *';

// ---------- Récap mensuel ----------

/**
 * Fenêtre d'envoi du récap : du 1er du mois à 17 h UTC (18 h ou 19 h à Paris, en soirée) à la fin du 2. Plusieurs
 * passages horaires dans la fenêtre : un lot trop gros pour un passage se termine au suivant.
 */
export function recapPushPeriod(now: number): { year: number; month: number } | undefined {
  const d = new Date(now);
  const day = d.getUTCDate();
  if (!((day === 1 && d.getUTCHours() >= 17) || day === 2)) return undefined;
  const month = d.getUTCMonth(); // mois précédent, 1-12
  return month === 0 ? { year: d.getUTCFullYear() - 1, month: 12 } : { year: d.getUTCFullYear(), month };
}

const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Texte du récap dans la langue de l'appareil (anglais ou français ; les autres langues retombent sur le français). */
export function recapMessage(job: Pick<RecapPushJob, 'name' | 'titles' | 'seconds'>, period: { year: number; month: number }, lang: string): PushMessage {
  const ym = `${period.year}-${String(period.month).padStart(2, '0')}`;
  const hours = Math.round(job.seconds / 3600);
  const base = { url: `#/retro/${ym}`, tag: `laststream-recap-${ym}` };
  if (lang.toLowerCase().startsWith('en')) {
    const month = MONTHS_EN[period.month - 1]!;
    const titles = job.titles === 1 ? '1 title' : `${job.titles} titles`;
    return {
      ...base,
      title: `${job.name}, your ${month} recap is ready`,
      body: hours >= 1 ? `${hours} h of watching, ${titles}. Come see your month.` : `${titles} this month. Come see your month.`,
    };
  }
  const month = MONTHS_FR[period.month - 1]!;
  // « d'avril », « d'août », « d'octobre » ; « de novembre ».
  const of = /^[aeiou]/.test(month) ? `d’${month}` : `de ${month}`;
  const titles = job.titles === 1 ? '1 titre' : `${job.titles} titres`;
  return {
    ...base,
    title: `${job.name}, ton récap ${of} est prêt`,
    body: hours >= 1 ? `${hours} h devant l’écran, ${titles}. Viens voir ton mois.` : `${titles} ce mois-ci. Viens voir ton mois.`,
  };
}

/** Profils examinés par réservation, et envois au plus par passage (sous la limite de sous-requêtes du Worker). */
const RECAP_BATCH = 200;
const MAX_SENDS_PER_RUN = 3000;

export async function runRecapPush(push: PushRepo, now: number, config: PushConfig, doFetch: typeof fetch = fetch): Promise<number> {
  const period = recapPushPeriod(now);
  if (period === undefined) return 0;
  const ym = `${period.year}-${String(period.month).padStart(2, '0')}`;
  const from = new Date(Date.UTC(period.year, period.month - 1, 1)).toISOString();
  const to = new Date(Date.UTC(period.year, period.month, 1)).toISOString();
  let sent = 0;
  let attempts = 0;
  for (;;) {
    const { jobs, more } = await push.claimRecapPush({ key: `recap:${ym}`, from, to, now, limit: RECAP_BATCH });
    attempts += jobs.reduce((n, job) => n + job.targets.length, 0);
    sent += await deliver(push, jobs.map((job) => ({ targets: job.targets, message: (target) => recapMessage(job, period, target.lang) })), config, doFetch);
    if (!more || attempts >= MAX_SENDS_PER_RUN) break;
  }
  if (sent > 0) console.log('[push] récap', ym, { sent });
  return sent;
}

/** Passage horaire : tous les jobs, chacun isolé (l'échec de l'un n'empêche pas les autres). */
export async function runPushJobs(push: PushRepo, now: number = Date.now(), config: PushConfig = pushConfig(), doFetch: typeof fetch = fetch): Promise<void> {
  if (!pushEnabled(config)) return;
  try {
    await runRecapPush(push, now, config, doFetch);
  } catch (err) {
    console.error('[push] récap échoué', err instanceof Error ? err.name : 'inconnue');
  }
}
