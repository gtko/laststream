import { friendName, setEveningJoin, setEveningSource, type Evening as HomeEvening } from './homeSocial';
import { answerEvening, getEveningList, loadEvenings } from './eveningsStore';
import type { Evening } from './socialV3Api';

const HORIZON_MS = 7 * 24 * 3600 * 1000;
const HOME_MAX = 4;

export function toHomeEvenings(items: readonly Evening[], now: number = Date.now()): HomeEvening[] {
  return items
    .filter((e) => e.status === 'scheduled' && e.myResponse !== 'no' && e.startsAt >= now && e.startsAt - now <= HORIZON_MS)
    .sort((a, b) => a.startsAt - b.startsAt)
    .slice(0, HOME_MAX)
    .map((e) => ({
      id: e.id,
      startsAt: e.startsAt,
      title: e.title,
      host: e.isHost ? undefined : friendName(e.host),
      going: e.guests.filter((g) => g.response === 'yes').map((g) => g.profile.pid),
      joinable: !e.isHost && e.myResponse !== 'yes',
    }));
}

export function connectHomeEvenings(): void {
  setEveningSource(() => toHomeEvenings(getEveningList('upcoming').items));
  setEveningJoin((id) => answerEvening(id, 'yes'));
}

export const loadHomeEvenings = (): Promise<void> => loadEvenings('upcoming');
