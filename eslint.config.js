import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['dist', 'evidence', 'demo-vault', 'src-tauri/target', 'src-tauri/gen', '.assistant-work', '.delivery-work', 'artifacts']),
  // Nested checkouts have their own source, dependencies and generated bundles.
  // Lint this checkout only; scanning those copies can exhaust the Node heap.
  globalIgnores(['.worktrees', '.claude/worktrees']),
  // Vendored agent skills are independent toolkits, with their own dependencies and checks.
  globalIgnores(['.agents/skills', '.claude/skills/stageshow']),
  // A Workflow script is the body of an async function with a top-level return, not a module.
  globalIgnores(['.claude/skills/*/*.workflow.js']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended, reactRefresh.configs.vite],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['e2e/**/*.ts'],
    languageOptions: { globals: { ...globals.node, ...globals.mocha } },
  },
  {
    files: ['**/*.{js,mjs}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
]);
