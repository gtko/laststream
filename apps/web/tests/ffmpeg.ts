import { execFileSync } from 'node:child_process';

/**
 * ffmpeg est exigé par les tests qui fabriquent de vrais fichiers vidéo : jamais ignorés en silence.
 * CI : installé par la CI (apt-get install ffmpeg) ; en local, installer ffmpeg.
 */
export function requireFfmpeg(): void {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  } catch {
    throw new Error('ffmpeg est requis pour les tests vidéo réels : installer ffmpeg.');
  }
}
