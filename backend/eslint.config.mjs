// ESLint flat config for the API.
//
// The project had no linter at all, which is why ~150 `any`s accumulated and why
// a fire-and-forget audit write could be added without anyone noticing. The rules
// below are chosen for defects this codebase actually had, not for style:
//
//   * `no-floating-promises` — the audit trail, the event bus and the notification
//     dispatcher are deliberately fire-and-forget. "Deliberately" must look
//     different from "forgot to await"; this rule is the difference.
//   * `no-misused-promises` — an async function passed where a void callback is
//     expected (Express handlers, event listeners) silently loses its rejection.
//   * `no-explicit-any` stays a warning: the backlog is real, but new `any`s
//     should be visible in review rather than blocked.
//   * `no-console` — the API logs through Nest's Logger; a stray console.log in a
//     request path is invisible to the structured log.
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', '*.config.js', '*.config.mjs'],
  },
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts', 'test/**/*.ts'],
    languageOptions: {
      parserOptions: {
        // Type-aware linting: required for no-floating-promises to see through
        // `someAsyncFn()` as an expression statement. Both projects are listed
        // because tsconfig.json deliberately excludes specs and test/, while
        // tsconfig.spec.json includes them.
        project: ['./tsconfig.json', './tsconfig.spec.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'no-console': 'error',
      'no-floating-promises': 'off',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      // Nest's DI and decorators make empty interfaces and constructors normal.
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    // Tests may reach for `any` to build partial fixtures, and they log freely.
    files: ['**/*.spec.ts', 'test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      'no-console': 'off',
    },
  },
  {
    // `prisma/seed.ts` is a script run with `ts-node --transpile-only` and is not
    // part of either tsconfig project, so it is linted without type information.
    // Untyped rules still catch unused variables and stray console calls.
    files: ['prisma/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      'no-console': 'off',
    },
  },
);
