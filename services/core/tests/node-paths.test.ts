import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isEntryModule } from '../src/platform/node/paths.js';

describe('isEntryModule (lancement direct de src/server.ts)', () => {
  it('vrai pour le script lancé, y compris par un lien symbolique ; faux sinon', () => {
    const dir = mkdtempSync(join(tmpdir(), 'entry-'));
    try {
      const script = join(dir, 'server.js');
      writeFileSync(script, '');
      const link = join(dir, 'lien.js');
      symlinkSync(script, link);
      const url = pathToFileURL(script).href;
      expect(isEntryModule(url, script)).toBe(true);
      expect(isEntryModule(url, link)).toBe(true);
      expect(isEntryModule(url, join(dir, 'autre.js'))).toBe(false);
      expect(isEntryModule(url, undefined)).toBe(false);
      expect(isEntryModule(url, '')).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
