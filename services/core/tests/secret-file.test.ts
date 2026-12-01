import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getSecret, loadEnvFile } from '../src/platform/node/secret-file.js';

// LASTADDON_SECRET chiffre toutes les configurations et signe les liens de lecture : une clé perdue ou remplacée par
// erreur les rend toutes illisibles. Ces tests gardent l'écriture du .env (auto-hébergement, image Docker : /data/.env)
// dans les cas que config-env.test.ts ne couvre pas : fichier déjà présent, ligne vide, autres réglages à préserver.

let dir: string;
let n = 0;
const file = (content?: string): string => {
  const path = join(dir, `env-${n++}.env`);
  if (content !== undefined) writeFileSync(path, content, 'utf8');
  return path;
};
const KEY_LINE = /^LASTADDON_SECRET=([A-Za-z0-9_-]{43})$/m;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'lastaddon-secret-'));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('getSecret : écriture du .env', () => {
  it('nouveau fichier : lisible par le seul propriétaire (0600)', () => {
    vi.stubEnv('LASTADDON_SECRET', '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const path = file();
    getSecret(path);
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it('ligne LASTADDON_SECRET vide : remplacée sur place, les autres réglages restent', () => {
    vi.stubEnv('LASTADDON_SECRET', '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const path = file('# réglages\nPORT=7000\nLASTADDON_SECRET=\nLASTADDON_ALLOW_SIGNUP=1\n');
    const secret = getSecret(path);
    const content = readFileSync(path, 'utf8');
    expect(content).toBe(`# réglages\nPORT=7000\nLASTADDON_SECRET=${secret}\nLASTADDON_ALLOW_SIGNUP=1\n`);
    expect(content.match(/LASTADDON_SECRET=/g)).toHaveLength(1);
  });

  it('ligne « export LASTADDON_SECRET= » vide : remplacée aussi, sans doublon', () => {
    vi.stubEnv('LASTADDON_SECRET', '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const path = file('export LASTADDON_SECRET=\n');
    const secret = getSecret(path);
    expect(readFileSync(path, 'utf8')).toBe(`LASTADDON_SECRET=${secret}\n`);
  });

  it('fichier sans la clé ni saut de ligne final : clé ajoutée sur sa propre ligne', () => {
    vi.stubEnv('LASTADDON_SECRET', '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const path = file('PORT=7000');
    const secret = getSecret(path);
    expect(readFileSync(path, 'utf8')).toBe(`PORT=7000\nLASTADDON_SECRET=${secret}\n`);
  });

  it('clé déjà présente (entre guillemets) : relue telle quelle, fichier inchangé, aucun avertissement', () => {
    vi.stubEnv('LASTADDON_SECRET', '');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const value = 'k'.repeat(40);
    const content = `PORT=7000\nLASTADDON_SECRET="${value}"\n`;
    const path = file(content);
    expect(getSecret(path)).toBe(value);
    expect(readFileSync(path, 'utf8')).toBe(content);
    expect(warn).not.toHaveBeenCalled();
  });

  it('la variable d’environnement prime sur le fichier, qui n’est ni lu ni écrit', () => {
    const value = 'e'.repeat(32);
    vi.stubEnv('LASTADDON_SECRET', value);
    const path = file('LASTADDON_SECRET=\n');
    expect(getSecret(path)).toBe(value);
    expect(readFileSync(path, 'utf8')).toBe('LASTADDON_SECRET=\n');
  });

  it('l’avertissement donne le chemin du fichier, jamais la clé générée', () => {
    vi.stubEnv('LASTADDON_SECRET', '');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const path = file();
    const secret = getSecret(path);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain(path);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain(secret);
    expect(readFileSync(path, 'utf8')).toMatch(KEY_LINE);
  });

  it('deux démarrages de suite : la même clé (aucune régénération)', () => {
    vi.stubEnv('LASTADDON_SECRET', '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const path = file();
    expect(getSecret(path)).toBe(getSecret(path));
  });
});

describe('loadEnvFile', () => {
  it('charge les valeurs du .env sans écraser une variable déjà définie', () => {
    const path = file('LASTADDON_TEST_FROM_FILE=fichier\nLASTADDON_TEST_KEEP=fichier\n# LASTADDON_TEST_COMMENT=non\n');
    vi.stubEnv('LASTADDON_ENV_FILE', path);
    vi.stubEnv('LASTADDON_TEST_KEEP', 'environnement');
    vi.stubEnv('LASTADDON_TEST_FROM_FILE', undefined);
    loadEnvFile();
    expect(process.env.LASTADDON_TEST_FROM_FILE).toBe('fichier');
    expect(process.env.LASTADDON_TEST_KEEP).toBe('environnement');
    expect(process.env.LASTADDON_TEST_COMMENT).toBeUndefined();
  });

  it('fichier absent : aucune erreur, rien de chargé', () => {
    vi.stubEnv('LASTADDON_ENV_FILE', join(dir, 'absent.env'));
    expect(() => loadEnvFile()).not.toThrow();
  });
});
