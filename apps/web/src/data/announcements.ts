import { call } from './userApi';

export interface PublicAnnouncement { id: string; title: string; message: string; level: 'info' | 'warning' }

export async function fetchPublicAnnouncements(): Promise<PublicAnnouncement[]> {
  const r = await call<{ announcements?: PublicAnnouncement[] }>('/announcements', { prefix: '', anonymous: true });
  return r.announcements ?? [];
}
