import { resolve } from 'node:path';

export interface CliOptions {
  port?: string;
  uiDir?: string;
  dataDir?: string;
}

const OPTION_KEYS: Readonly<Record<string, keyof CliOptions>> = {
  '--port': 'port',
  '--ui': 'uiDir',
  '--data': 'dataDir',
};

export function parseCliArgs(argv: readonly string[], cwd: string): CliOptions {
  const options: CliOptions = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    if (!Object.hasOwn(OPTION_KEYS, flag)) {
      throw new Error(`option inconnue : ${flag} (options : --port <n>, --ui <dossier>, --data <dossier>)`);
    }
    let value: string | undefined;
    if (eq === -1) {
      value = argv[i + 1];
      i += 1;
    } else {
      value = arg.slice(eq + 1);
    }
    if (value === undefined || value.trim() === '' || value.startsWith('--')) {
      throw new Error(`${flag} exige une valeur`);
    }
    const key = OPTION_KEYS[flag] ?? 'port';
    options[key] = key === 'port' ? value.trim() : resolve(cwd, value);
  }
  return options;
}
