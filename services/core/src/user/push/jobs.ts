import type { PushRepo } from '../repo.js';
import { deliver, type PushConfig, type PushMessage, pushConfig, pushEnabled } from './send.js';
import type { RecapPushJob } from './store.js';

export const PUSH_CRON = '41 * * * *';

export function recapPushPeriod(now: number): { year: number; month: number } | undefined {
  const d = new Date(now);
  const day = d.getUTCDate();
  if (!((day === 1 && d.getUTCHours() >= 17) || day === 2)) return undefined;
  const month = d.getUTCMonth();
  return month === 0 ? { year: d.getUTCFullYear() - 1, month: 12 } : { year: d.getUTCFullYear(), month };
}

const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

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
  const of = /^[aeiou]/.test(month) ? `d’${month}` : `de ${month}`;
  const titles = job.titles === 1 ? '1 titre' : `${job.titles} titres`;
  return {
    ...base,
    title: `${job.name}, ton récap ${of} est prêt`,
    body: hours >= 1 ? `${hours} h devant l’écran, ${titles}. Viens voir ton mois.` : `${titles} ce mois-ci. Viens voir ton mois.`,
  };
}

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

export async function runPushJobs(push: PushRepo, now: number = Date.now(), config: PushConfig = pushConfig(), doFetch: typeof fetch = fetch): Promise<void> {
  if (!pushEnabled(config)) return;
  try {
    await runRecapPush(push, now, config, doFetch);
  } catch (err) {
    console.error('[push] récap échoué', err instanceof Error ? err.name : 'inconnue');
  }
}
