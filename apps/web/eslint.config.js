import globals from 'globals';
import { htmlSinkRule } from './scripts/eslint-html-sink.mjs';

// LAST-120 : aucun contenu non littéral ne doit atteindre innerHTML / outerHTML / insertAdjacentHTML sans échappement.
// Règle active partout : src/**/*.js via ESLint (sites hérités gelés dans eslint-suppressions.json) et src/**/*.ts via oxlint (.oxlintrc.json).
// Gel initial : `npx eslint src --suppress-rule laststream/no-html-sink`. Après des corrections, réduire le gel : `npx eslint src --prune-suppressions`.
// Une exception ponctuelle se justifie par un commentaire `// eslint-disable-next-line laststream/no-html-sink -- échappé par escapeHtml` (src/data/format.ts).

export default [
  {
    files: ['src/**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.browser } },
    rules: { 'no-undef': 'error', 'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }], 'no-redeclare': 'error' },
  },
  {
    files: ['src/**/*.js'],
    plugins: { laststream: { rules: { 'no-html-sink': htmlSinkRule } } },
    rules: { 'laststream/no-html-sink': 'error' },
  },
];
