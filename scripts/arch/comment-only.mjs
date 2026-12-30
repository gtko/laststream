import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { stripComments } from './comment-scanners.mjs';
import { REPO_ROOT } from './repo.mjs';

const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
const mergeBases = new Map();

export function onlyCommentsChanged(baseRef, file) {
  if (!mergeBases.has(baseRef)) mergeBases.set(baseRef, git('merge-base', baseRef, 'HEAD').trim());
  let before;
  try {
    before = git('show', `${mergeBases.get(baseRef)}:${file}`);
  } catch {
    return false;
  }
  const after = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
  return stripComments(before, file) === stripComments(after, file);
}
