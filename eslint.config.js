import moor from '@moor/config/eslint';

export default [
  ...moor,
  {
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  // Shipped code never logs: a stray log could print keys, notes or addresses to the browser console.
  {
    files: ['apps/web/src/**/*.{ts,tsx}', 'packages/shielded/src/**/*.ts'],
    rules: { 'no-console': ['error', {}], 'no-debugger': 'error' },
  },
  {
    files: ['packages/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [{ group: ['@moor/web'], message: 'Packages never import from the app.' }] },
      ],
    },
  },
];
