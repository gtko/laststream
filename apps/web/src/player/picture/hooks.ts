export interface HookPass {
  desc: string;
  hook: string;
  binds: string[];
  save: string;
  width: string;
  height: string;
  when: string;
  body: string;
}

function applyDirective(cur: HookPass, key: string, val: string): void {
  switch (key.toUpperCase()) {
    case 'DESC': cur.desc = val; break;
    case 'HOOK': cur.hook = val; break;
    case 'BIND': cur.binds.push(val); break;
    case 'SAVE': cur.save = val; break;
    case 'WIDTH': cur.width = val; break;
    case 'HEIGHT': cur.height = val; break;
    case 'WHEN': cur.when = val; break;
    default: break;
  }
}

export function parseHooks(src: string): HookPass[] {
  const passes: HookPass[] = [];
  let cur: HookPass | null = null;
  let code = false;
  for (const line of src.split(/\r?\n/)) {
    const m = /^\s*\/\/!(\w+)\s*(.*?)\s*$/.exec(line);
    if (m) {
      if (!cur || code) {
        cur = { desc: '', hook: '', binds: [], save: '', width: '', height: '', when: '', body: '' };
        passes.push(cur);
        code = false;
      }
      const [, key = '', val = ''] = m;
      applyDirective(cur, key, val);
      continue;
    }
    if (!cur) continue;
    if (line.trim()) code = true;
    cur.body += line + '\n';
  }
  return passes.filter((p) => p.hook && p.body.trim());
}

export type SizeOf = (name: string) => { w: number; h: number } | null;

export function evalRpn(expr: string, size: SizeOf): number {
  const st: number[] = [];
  const pop = (): number => {
    const v = st.pop();
    if (v === undefined) throw new Error('rpn: pile vide');
    return v;
  };
  for (const tok of expr.trim().split(/\s+/).filter(Boolean)) {
    const ref = /^(\w+)\.(w|width|h|height)$/.exec(tok);
    if (ref) {
      const [, name = '', dim = ''] = ref;
      const s = size(name);
      if (!s) throw new Error('rpn: texture inconnue ' + name);
      st.push(dim.startsWith('w') ? s.w : s.h);
      continue;
    }
    if (tok === '!') { st.push(pop() ? 0 : 1); continue; }
    if ('+-*/<>='.includes(tok) && tok.length === 1) {
      const b = pop();
      const a = pop();
      st.push(tok === '+' ? a + b : tok === '-' ? a - b : tok === '*' ? a * b : tok === '/' ? a / b : tok === '<' ? +(a < b) : tok === '>' ? +(a > b) : +(a === b));
      continue;
    }
    const n = Number(tok);
    if (!Number.isFinite(n)) throw new Error('rpn: jeton ' + tok);
    st.push(n);
  }
  const [result] = st;
  if (st.length !== 1 || result === undefined) throw new Error('rpn: expression incomplète');
  return result;
}

function bindDefs(name: string, sampler: string): string {
  return 'uniform sampler2D ' + sampler + ';\nuniform vec2 ' + name + '_size;\n' +
    '#define ' + name + '_raw ' + sampler + '\n' +
    '#define ' + name + '_pos v_pos\n' +
    '#define ' + name + '_pt (1.0 / ' + name + '_size)\n' +
    '#define ' + name + '_tex(p) texture(' + sampler + ', (p))\n' +
    '#define ' + name + '_texOff(off) ' + name + '_tex(v_pos + ' + name + '_pt * vec2(off))\n' +
    '#define ' + name + '_mul 1.0\n';
}

export const samplerOf = (name: string): string => 'ls_' + name;

export function fragmentSource(pass: HookPass): string {
  const binds = [...new Set(pass.binds)];
  return '#version 300 es\nprecision highp float;\nprecision highp int;\nin vec2 v_pos;\nout vec4 ls_out;\n' +
    binds.map((b) => bindDefs(b, samplerOf(b))).join('') +
    pass.body + '\nvoid main() { ls_out = hook(); }\n';
}
