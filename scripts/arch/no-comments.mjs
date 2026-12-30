import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { findComments, languageOf, stripComments } from './comment-scanners.mjs';
import { REPO_ROOT } from './repo.mjs';

const args = process.argv.slice(2);
const fix = args.includes('--fix');
const staged = args.includes('--staged');
const named = args.filter((a) => !a.startsWith('--')).map((f) => path.relative(REPO_ROOT, path.resolve(f)).split(path.sep).join('/'));

const git = (...cmd) => execFileSync('git', cmd, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean);
const listed = staged ? git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z') : git('ls-files', '-z', '--cached', '--others', '--exclude-standard');
const files = (named.length > 0 ? named : listed).filter((f) => languageOf(f) && fs.existsSync(path.join(REPO_ROOT, f)));

let count = 0;
let touched = 0;
for (const file of files) {
  const full = path.join(REPO_ROOT, file);
  const src = fs.readFileSync(full, 'utf8');
  const found = findComments(src, file);
  if (found.length === 0) continue;
  count += found.length;
  touched++;
  if (fix) fs.writeFileSync(full, stripComments(src, file));
  else for (const c of found) console.error(`${file}:${c.line}: commentaire interdit : ${c.text.replace(/\s+/g, ' ').slice(0, 100)}`);
}

if (fix) console.log(`${count} commentaires retirés dans ${touched} fichiers.`);
else if (count > 0) {
  console.error(`\n${count} commentaires interdits dans ${touched} fichiers. Pour les retirer : bun run lint:comments:fix`);
  process.exit(1);
} else console.log(`Aucun commentaire dans ${files.length} fichiers.`);
