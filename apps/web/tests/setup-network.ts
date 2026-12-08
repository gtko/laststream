/* Branche le port réseau des domaines (comme boot.ts en production) sur le `fetch` global du moment : les tests qui
 * remplacent `fetch` (vi.stubGlobal, vi.spyOn) continuent de voir leurs requêtes. */
import { wireNetwork } from '../src/composition';

wireNetwork((input, init) => fetch(input, init));
