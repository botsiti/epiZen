import { createHash } from 'node:crypto';
import { browser } from '@wdio/globals';
import { readFileSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TauriCapabilities } from '@wdio/tauri-service';
import { makeBigVault } from './big-vault';
import { failureScreenshotName } from './failure-screenshot';
import { APP, COPY_PREFIX, DEMO_VAULT, EVIDENCE, PERIODIC, vaultCopy } from './paths';
import { builtInPeriodicText } from '../src/lib/periodic';
import { setProperty } from '../src/lib/edits';
import { DEFAULT_PERIODIC, rememberPeriodic } from '../src/lib/periodic';
import { addBaseFixtures } from './bases-fixture';
import { assertTestDesktop } from './desktop';

assertTestDesktop();

// Tests only ever touch a copy of the demo vault. The launcher makes the copy once;
// the test workers it starts inherit the path through the environment.
process.env.EPIZEN_E2E_VAULT ??= copyDemoVault();
// Refuses anything that isn't such a copy, before an app is opened on it or it is deleted.
vaultCopy();
// The app inherits this environment. A vault set in your shell must not leak into a test,
// and the app keeps its settings (the last vault, periodic notes) next to the copy, never in
// your own config folder.
delete process.env.EPIZEN_VAULT;
process.env.EPIZEN_CONFIG_DIR = join(dirname(vaultCopy()), 'config');

function copyDemoVault() {
  const copy = join(mkdtempSync(join(tmpdir(), COPY_PREFIX)), 'demo-vault');
  cpSync(DEMO_VAULT, copy, { recursive: true });
  cpSync(DEMO_VAULT, join(dirname(copy), 'preferences-vault'), { recursive: true });
  cpSync(DEMO_VAULT, join(dirname(copy), 'bases-vault'), { recursive: true });
  addBaseFixtures(join(dirname(copy), 'bases-vault'));
  cpSync(DEMO_VAULT, join(dirname(copy), 'base-files-vault'), { recursive: true });
  cpSync(DEMO_VAULT, join(dirname(copy), 'assistant-vault'), { recursive: true });
  cpSync(DEMO_VAULT, join(dirname(copy), 'language-vault'), { recursive: true });
  cpSync(DEMO_VAULT, join(dirname(copy), 'filters-vault'), { recursive: true });
  addBaseFixtures(join(dirname(copy), 'base-files-vault'));
  cpSync(DEMO_VAULT, join(dirname(copy), 'plugins-vault'), { recursive: true });
  const journal = join(dirname(copy), 'plugins-vault', 'Journal');
  mkdirSync(journal);
  for (const [day, focus] of [[1, 2], [2, 4], [3, 5], [24, undefined]] as const) {
    let text = builtInPeriodicText('day', new Date(2026, 10, day));
    text = setProperty(text, 'mood', '4');
    if (focus !== undefined) text = setProperty(text, 'focus', String(focus));
    writeFileSync(join(journal, `${String(day).padStart(2, '0')}.11.2026.md`), text, { flag: 'wx' });
  }
  // The demo vault's periodic notes, set up the way a user would in Settings.
  const config = join(dirname(copy), 'config');
  mkdirSync(config);
  const media = readFileSync(join(DEMO_VAULT, '..', 'test', 'fixtures', 'wallpaper-motion.gif'));
  const wallpapers = join(config, 'wallpapers'); mkdirSync(wallpapers);
  writeFileSync(join(wallpapers, `${createHash('sha256').update(media).digest('hex')}--Test aurora.gif`), media, { flag: 'wx' });
  // Vault::open canonicalizes paths (on macOS, /var resolves to /private/var).
  // Settings must use the same roots or the test vaults appear to need first-run setup.
  const canonicalParent = realpathSync(dirname(copy));
  const fieldNotes = join(canonicalParent, 'Field Notes');
  const readingRoom = join(canonicalParent, 'Reading Room');
  mkdirSync(fieldNotes);
  mkdirSync(readingRoom);
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ recentVaults: [fieldNotes, readingRoom], periodic: PERIODIC, legacyPeriodicVault: join(canonicalParent, 'demo-vault'), vaults: { [join(canonicalParent, 'preferences-vault')]: { complete: true, periodic: PERIODIC }, [join(canonicalParent, 'bases-vault')]: { complete: true, periodic: PERIODIC }, [join(canonicalParent, 'base-files-vault')]: { complete: true, periodic: PERIODIC }, [join(canonicalParent, 'assistant-vault')]: { complete: true, periodic: PERIODIC }, [join(canonicalParent, 'language-vault')]: { complete: true, periodic: rememberPeriodic(DEFAULT_PERIODIC, PERIODIC) }, [join(canonicalParent, 'filters-vault')]: { complete: true, periodic: PERIODIC }, [join(canonicalParent, 'big-vault')]: { complete: true, periodic: DEFAULT_PERIODIC } } }));
  // A generated vault for the graph's 2,000-note check, beside the copy so it goes with it.
  makeBigVault(join(dirname(copy), 'big-vault'));
  mkdirSync(join(dirname(copy), 'starter-vault'));
  return copy;
}

/**
 * One app launch per spec file, each with its own arguments. The service starts every
 * launch up front, so each needs its own WebDriver port or they all answer on one.
 */
const launch = (port: number, spec: string, appArgs: string[]): TauriCapabilities => ({
  browserName: 'tauri',
  'tauri:options': { application: APP },
  'wdio:tauriServiceOptions': { appArgs, embeddedPort: port },
  'wdio:specs': [spec],
});

export const config: WebdriverIO.Config = {
  runner: 'local',
  specs: ['./specs/**/*.e2e.ts'],
  maxInstances: 1,
  capabilities: [
    launch(4445, './specs/no-vault.e2e.ts', []),
    launch(4446, './specs/vault-error.e2e.ts', ['--vault', join(tmpdir(), 'epizen-no-such-vault')]),
    launch(4447, './specs/vault.e2e.ts', ['--vault', vaultCopy()]),
    launch(4448, './specs/graph-2000.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'big-vault')]),
    launch(4450, './specs/preferences.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'preferences-vault')]),
    launch(4451, './specs/bases.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'bases-vault')]),
    launch(4452, './specs/base-files.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'base-files-vault')]),
    launch(4453, './specs/plugins.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'plugins-vault')]),
    launch(4454, './specs/assistant.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'assistant-vault')]),
    launch(4455, './specs/library-filters.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'filters-vault')]),
    launch(4449, './specs/setup.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'starter-vault')]),
    launch(4456, './specs/vault-manager.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'Field Notes')]),
    launch(4457, './specs/language.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'language-vault')]),
  ],
  services: [['@wdio/tauri-service', { driverProvider: 'embedded' }]],
  framework: 'mocha',
  mochaOpts: { ui: 'bdd', timeout: 60_000 },
  reporters: ['spec'],
  logLevel: 'warn',
  waitforTimeout: 10_000,

  onPrepare() {
    rmSync(EVIDENCE, { recursive: true, force: true });
    mkdirSync(EVIDENCE, { recursive: true });
  },
  // Display selection runs in prepareWindow's Mocha before hook. WDIO logs and ignores
  // errors from its own `before` hook, which could let a hidden-window run appear to pass.
  // The service launches all test apps up front. Reorder the current test window at its
  // floating level without activating it, so earlier windows or another Space cannot occlude
  // its WebKit renderer and suspend animation frames.
  async beforeTest() {
    // A failed secondary-window journey can leave WebDriver targeting the prompt or tray.
    if (await browser.getWindowHandle() !== 'main') await browser.switchToWindow('main');
    await browser.execute(async () => {
      const tauri = (window as unknown as { __TAURI__: { window: { getCurrentWindow: () => { setAlwaysOnTop: (value: boolean) => Promise<void> } } } }).__TAURI__;
      const current = tauri.window.getCurrentWindow();
      await current.setAlwaysOnTop(false);
      await current.setAlwaysOnTop(true);
    });
  },
  // The next worker gets the floating slot; leave the keyboard focus with the user.
  async after() {
    if (await browser.getWindowHandle() !== 'main') await browser.switchToWindow('main');
    await browser.execute(async () => {
      const tauri = (window as unknown as { __TAURI__: { window: { getCurrentWindow: () => { setAlwaysOnTop: (value: boolean) => Promise<void> } } } }).__TAURI__;
      await tauri.window.getCurrentWindow().setAlwaysOnTop(false);
    });
  },
  async afterTest(test, _context, { passed }) {
    if (!passed) await browser.saveScreenshot(join(EVIDENCE, failureScreenshotName(test.parent, test.title)));
  },
  onComplete() {
    // The native service can finish its final settings flush while shutting the apps down.
    // Retry only removal of this run's verified disposable directory, never test assertions.
    rmSync(dirname(vaultCopy()), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },
};
