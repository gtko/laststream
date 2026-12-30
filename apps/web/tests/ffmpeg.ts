import { execFileSync } from 'node:child_process';

export function requireFfmpeg(): void {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  } catch {
    throw new Error('ffmpeg est requis pour les tests vidéo réels : installer ffmpeg.');
  }
}
