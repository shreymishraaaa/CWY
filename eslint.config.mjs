import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/.turbo/**', '**/generated/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-empty-object-type': ['error', { allowInterfaces: 'with-single-extends' }],
    },
  },
  {
    // Web-only invariants carried over verbatim from the old repo's
    // eslint.config.mjs. The two no-restricted-syntax bans are a documented
    // team rule: React StrictMode double-invokes effects, so a write issued
    // from an effect fires twice.
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      // Descendant selectors — "a write call ANYWHERE INSIDE a useEffect call".
      // The order matters and is easy to invert: a `:has()` form would instead
      // match a write that CONTAINS a useEffect, which nothing ever does, so the
      // rule would sit in the config enforcing nothing.
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "CallExpression[callee.name='useEffect'] CallExpression[callee.name=/^(apiPost|apiPut|apiPatch|apiDelete)$/]",
          message:
            'No writes from effects — effects may GET, only user events may POST. StrictMode double-invokes effects, so a write from one fires twice.',
        },
        {
          selector:
            "CallExpression[callee.name='useEffect'] CallExpression[callee.property.name=/^mutate(Async)?$/]",
          message:
            'No mutation calls from effects — trigger mutations from user events only.',
        },
      ],
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
);
