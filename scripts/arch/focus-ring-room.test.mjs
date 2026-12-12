// Anneau de focus jamais rogné (règle de gregoire, 2026-12-12) : toute zone qui défile de côté dans les CSS de apps/web
// laisse la place de l'anneau et de la carte agrandie, avec le jeton --ring-room (styles.css, plus grand en TV) :
//   padding-inline: var(--ring-room); margin-inline: calc(-1 * var(--ring-room)); (idem en hauteur, scroll-padding)
// Contrôle statique : il couvre aussi les écrans absents des tests visuels. Le contrôle mesuré (anneau entier sur
// chaque élément focalisable de chaque écran) est dans apps/web/scripts/visual/page-checks.mjs (focusRingIssues).
// Zones sans rien de focalisable (bloc de code, tableau d'admin) : exceptions gelées, qui ne peuvent que rétrécir.
import test from 'node:test';

import { findScrollersWithoutRingRoom, walkFiles } from './helpers.mjs';
import { REPO_ROOT, listRatchet, readRepoFile } from './repo.mjs';

test('focus : chaque zone qui défile de côté laisse la place de l’anneau (var(--ring-room))', () => {
  const files = walkFiles(REPO_ROOT, 'apps/web/src', { extensions: ['.css'] });
  const found = files.flatMap((f) => findScrollersWithoutRingRoom(readRepoFile(f)).map((sel) => `${f}: ${sel}`));
  listRatchet('css-scroller-without-ring-room', 'Zones qui défilent sans place pour l’anneau de focus (ajouter padding/margin en var(--ring-room) dans le même bloc)', found);
});
