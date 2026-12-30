import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertSecretStrength, parseEnvFile, SECRET_KEY, secretFromEnv } from '../../config/secret.js';
import { runtimeEnv } from '../index.js';
import { projectRoot } from './paths.js';

export function envFilePath(): string {
  const root = projectRoot();
  const override = runtimeEnv().get('LASTADDON_ENV_FILE')?.trim();
  return override ? resolve(root, override) : resolve(root, '.env');
}

export function loadEnvFile(): void {
  const path = envFilePath();
  if (!existsSync(path)) return;
  const env = runtimeEnv();
  const values = parseEnvFile(readFileSync(path, 'utf8'));
  for (const [key, value] of Object.entries(values)) {
    if (env.get(key) === undefined) env.set?.(key, value);
  }
}

export function getSecret(path: string = envFilePath()): string {
  const fromEnv = secretFromEnv();
  if (fromEnv !== undefined) return fromEnv;

  const fileValues = existsSync(path) ? parseEnvFile(readFileSync(path, 'utf8')) : {};
  const fromFile = fileValues[SECRET_KEY]?.trim();
  if (fromFile) return assertSecretStrength(fromFile);

  const generated = randomBytes(32).toString('base64url');
  writeSecretToEnvFile(path, generated);
  console.warn(`${SECRET_KEY} absent : une clé aléatoire a été générée et enregistrée dans ${path}.`);
  return generated;
}

function writeSecretToEnvFile(path: string, secret: string): void {
  const line = `${SECRET_KEY}=${secret}`;
  if (!existsSync(path)) {
    writeFileSync(path, `${line}\n`, { encoding: 'utf8', mode: 0o600 });
    return;
  }
  const content = readFileSync(path, 'utf8');
  const keyLine = /^[ \t]*(?:export[ \t]+)?LASTADDON_SECRET[ \t]*=.*$/m;
  if (keyLine.test(content)) {
    writeFileSync(path, content.replace(keyLine, line), 'utf8');
    return;
  }
  const separator = content.length === 0 || content.endsWith('\n') ? '' : '\n';
  appendFileSync(path, `${separator}${line}\n`, 'utf8');
}
