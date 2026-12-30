import { call } from './userApi';

export interface DeviceLoginStart {
  code: string;
  poll: string;
  expiresAt: string;
  interval: number;
}

export type DeviceLoginPoll = { status: 'pending' } | { status: 'approved'; token: string; expiresAt: string; profileId: string | null };

export interface DeviceLoginInfo {
  device: string;
  state: 'pending' | 'approved';
  expiresAt: string;
}

export const startDeviceLogin = (name?: string) =>
  call<DeviceLoginStart>('/device-login', { method: 'POST', body: name ? { name } : {}, anonymous: true });
export const pollDeviceLogin = (poll: string) => call<DeviceLoginPoll>('/device-login/poll', { method: 'POST', body: { poll }, anonymous: true });
export const cancelDeviceLogin = (poll: string) => call<void>('/device-login/cancel', { method: 'POST', body: { poll }, anonymous: true });
export const deviceLoginInfo = (code: string) => call<DeviceLoginInfo>('/device-login/code/' + encodeURIComponent(code));
export const approveDeviceLogin = (code: string) => call<void>('/device-login/approve', { method: 'POST', body: { code } });
export const denyDeviceLogin = (code: string) => call<void>('/device-login/deny', { method: 'POST', body: { code } });
