import test from 'node:test';

import { findScrollersWithoutRingRoom, walkFiles } from './helpers.mjs';
import { REPO_ROOT, listRatchet, readRepoFile } from './repo.mjs';

test('focus : chaque zone qui défile de côté laisse la place de l’anneau (var(--ring-room))', () => {
  const files = walkFiles(REPO_ROOT, 'apps/web/src', { extensions: ['.css'] });
  const found = files.flatMap((f) => findScrollersWithoutRingRoom(readRepoFile(f)).map((sel) => `${f}: ${sel}`));
  listRatchet('css-scroller-without-ring-room', 'Zones qui défilent sans place pour l’anneau de focus (ajouter padding/margin en var(--ring-room) dans le même bloc)', found);
});

test('focus : jamais de contain paint sur les cartes et les rangées', () => {
  const css = readRepoFile('apps/web/src/styles/styles.css');
  const bad = [];
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sel = m[1].trim();
    if (!/(^|[\s,])\.(card|row|row-section)(?![\w-])/.test(sel)) continue;
    if (/contain:\s*[^;]*\b(paint|content|strict)\b/.test(m[2])) bad.push(sel);
  }
  if (bad.length) throw new Error('contain paint/content/strict sur : ' + bad.join(' | '));
});
