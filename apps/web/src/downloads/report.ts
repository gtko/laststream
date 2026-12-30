import { reportMessage } from '../data/monitor';

type LogData = Record<string, string | number> | undefined;

export function reportDownloadEvent(platform: string, event: string, data: LogData): void {
  if (event !== 'failed' || !data || data.code === 'quota_exceeded') return;
  try {
    const code = String(data.code ?? 'unknown');
    const detail = typeof data.detail === 'string' ? data.detail : 'none';
    reportMessage('download_failed', {
      level: 'warning',
      tags: { appPlatform: platform, code, detail },
      extra: { bytesDone: data.bytes, bytesTotal: data.total },
      fingerprint: ['download_failed', platform, code, detail],
    });
  } catch {
  }
}
