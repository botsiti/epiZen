import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const UI_TESTS = [
  'src/**/*.test.tsx',
  'test/**/*.test.tsx',
  'src/**/use*.test.ts',
  'src/lib/albumTracks.test.ts',
  'src/components/library/remoteImage.test.ts',
  'src/components/settings/windowTheme.test.ts',
  'test/e2e-window.test.ts',
];

export default defineConfig({
  plugins: [react()],
  // Two pages: the app, and the menu bar item's panel (src-tauri/src/tray.rs opens tray.html).
  build: {
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        tray: fileURLToPath(new URL('tray.html', import.meta.url)),
        capture: fileURLToPath(new URL('capture.html', import.meta.url)),
      },
    },
  },
  // Tauri needs a fixed dev port, and Vite clearing the screen would hide Rust errors.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
          exclude: UI_TESTS,
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'ui',
          include: UI_TESTS,
          environment: 'jsdom',
          pool: 'vmThreads',
          setupFiles: ['test/setup.ts'],
        },
      },
    ],
  },
});
