// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

/**
 * Non-negotiable: no synthetic speech anywhere (MASTER_PROMPT §10, ADR-012).
 * These restrictions make any use of the Web Speech synthesis API a lint error.
 */
const noSyntheticSpeech = {
  'no-restricted-globals': [
    'error',
    {
      name: 'speechSynthesis',
      message: 'Synthetic speech is forbidden. Use verified human recordings only.',
    },
    {
      name: 'SpeechSynthesisUtterance',
      message: 'Synthetic speech is forbidden. Use verified human recordings only.',
    },
  ],
  'no-restricted-properties': [
    'error',
    { object: 'window', property: 'speechSynthesis', message: 'Synthetic speech is forbidden.' },
    {
      object: 'globalThis',
      property: 'speechSynthesis',
      message: 'Synthetic speech is forbidden.',
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/node_modules/**',
      'apps/api/drizzle/**',
      '.claude/worktrees/**',
      'playwright-report/**',
      'test-results/**',
      '**/*.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      ...noSyntheticSpeech,
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx,js}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
  {
    files: ['**/scripts/**', '**/src/cli/**', '**/*.config.{js,ts}', 'e2e/**'],
    rules: { 'no-console': 'off' },
  },
);
