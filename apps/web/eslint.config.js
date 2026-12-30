import globals from 'globals';
import { htmlSinkRule } from './scripts/eslint-html-sink.mjs';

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
