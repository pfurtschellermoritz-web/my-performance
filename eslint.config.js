// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    // Keep effect-driven state resets visible without blocking this existing app flow.
    rules: {
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
  {
    // Supabase Edge Functions resolve npm: specifiers in the Deno runtime.
    files: ['supabase/functions/**/*.ts'],
    rules: {
      'import/no-unresolved': 'off',
    },
  },
]);