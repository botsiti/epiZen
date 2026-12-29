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

const SHARDS = {
  notes: [
    './specs/no-vault.e2e.ts',
    './specs/vault-error.e2e.ts',
    './specs/vault-notes.e2e.ts',
    './specs/graph-2000.e2e.ts',
    './specs/library-filters.e2e.ts',
    './specs/vault-manager.e2e.ts',
    './specs/language.e2e.ts',
  ],
  periodic: [
    './specs/vault-periodic.e2e.ts',
  ],
  'library-calendar': [
    './specs/vault-library-calendar.e2e.ts',
  ],
  settings: [
    './specs/business.e2e.ts',
    './specs/preferences.e2e.ts',
    './specs/bases.e2e.ts',
    './specs/base-files.e2e.ts',
    './specs/plugins.e2e.ts',
    './specs/setup.e2e.ts',
  ],
} as const;

type ShardName = keyof typeof SHARDS;

function selectedSpecs(): Set<string> | null {
  const shard = process.env.WDIO_SHARD?.trim();
  if (!shard) return null;
  if (!(shard in SHARDS)) {
    throw new Error(`Unknown WDIO_SHARD=${shard}. Expected one of: ${Object.keys(SHARDS).join(', ')}`);
  }
  return new Set<string>(SHARDS[shard as ShardName]);
}

const activeSpecs = selectedSpecs();
const needsSpec = (spec: string) => !activeSpecs || activeSpecs.has(spec);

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
  const parent = dirname(copy);
  if (needsSpec('./specs/vault-notes.e2e.ts')) cpSync(DEMO_VAULT, copy, { recursive: true });
  else mkdirSync(copy, { recursive: true });
  if (needsSpec('./specs/vault-periodic.e2e.ts')) cpSync(DEMO_VAULT, join(parent, 'periodic-vault'), { recursive: true });
  if (needsSpec('./specs/vault-library-calendar.e2e.ts')) cpSync(DEMO_VAULT, join(parent, 'library-calendar-vault'), { recursive: true });
  if (needsSpec('./specs/preferences.e2e.ts')) cpSync(DEMO_VAULT, join(parent, 'preferences-vault'), { recursive: true });
  if (needsSpec('./specs/business.e2e.ts')) {
    cpSync(DEMO_VAULT, join(parent, 'business-vault'), { recursive: true });
    const fixtures = join(parent, 'project-fixtures');
    const write = (base: string, file: string, contents: string) => {
      mkdirSync(dirname(join(base, file)), { recursive: true });
      writeFileSync(join(base, file), contents, { flag: 'wx' });
    };
    write(fixtures, 'Atlas/AGENTS.md', 'Use the test vault. Do not execute project commands.');
    write(fixtures, 'Atlas/CLAUDE.md', 'Keep original files intact.');
    write(fixtures, 'Atlas/README.md', 'Atlas research tools');
    write(fixtures, 'Atlas/.agents/skills/report/SKILL.md', '---\nname: report\n---\nReview the weekly notes.');
    write(fixtures, 'Atlas/.agents/skills/report/references/example.md', 'A sample report.');
    write(fixtures, 'Atlas/.worktrees/copy/AGENTS.md', 'Ignore this worktree.');
    write(fixtures, 'Atlas/plugins/studio/.claude-plugin/plugin.json', '{"name":"studio"}');
    write(fixtures, 'Studio/Sequence.mp4', 'Metadata only');
    write(fixtures, 'Outline.md', 'Season one');
    write(parent, 'project-home/.agents/skills/global-check/SKILL.md', 'Global test skill');
  }
  if (needsSpec('./specs/bases.e2e.ts')) {
    cpSync(DEMO_VAULT, join(parent, 'bases-vault'), { recursive: true });
    addBaseFixtures(join(parent, 'bases-vault'));
  }
  if (needsSpec('./specs/base-files.e2e.ts')) {
    cpSync(DEMO_VAULT, join(parent, 'base-files-vault'), { recursive: true });
    addBaseFixtures(join(parent, 'base-files-vault'));
  }
  if (needsSpec('./specs/language.e2e.ts')) cpSync(DEMO_VAULT, join(parent, 'language-vault'), { recursive: true });
  if (needsSpec('./specs/library-filters.e2e.ts')) cpSync(DEMO_VAULT, join(parent, 'filters-vault'), { recursive: true });
  if (needsSpec('./specs/plugins.e2e.ts')) {
    cpSync(DEMO_VAULT, join(parent, 'plugins-vault'), { recursive: true });
    const journal = join(parent, 'plugins-vault', 'Journal');
    mkdirSync(journal);
    for (const [day, focus] of [[1, 2], [2, 4], [3, 5], [24, undefined]] as const) {
      let text = builtInPeriodicText('day', new Date(2026, 10, day));
      text = setProperty(text, 'mood', '4');
      if (focus !== undefined) text = setProperty(text, 'focus', String(focus));
      writeFileSync(join(journal, `${String(day).padStart(2, '0')}.11.2026.md`), text, { flag: 'wx' });
    }
  }
  // The demo vault's periodic notes, set up the way a user would in Settings.
  const config = join(parent, 'config');
  mkdirSync(config);
  const media = readFileSync(join(DEMO_VAULT, '..', 'test', 'fixtures', 'wallpaper-motion.gif'));
  const wallpapers = join(config, 'wallpapers'); mkdirSync(wallpapers);
  writeFileSync(join(wallpapers, `${createHash('sha256').update(media).digest('hex')}--Test aurora.gif`), media, { flag: 'wx' });
  // Vault::open canonicalizes paths (on macOS, /var resolves to /private/var).
  // Settings must use the same roots or the test vaults appear to need first-run setup.
  const canonicalParent = realpathSync(parent);
  const fieldNotes = join(canonicalParent, 'Field Notes');
  const readingRoom = join(canonicalParent, 'Reading Room');
  mkdirSync(fieldNotes);
  mkdirSync(readingRoom);
  writeFileSync(
    join(config, 'settings.json'),
    JSON.stringify({
      recentVaults: [fieldNotes, readingRoom],
      periodic: PERIODIC,
      legacyPeriodicVault: join(canonicalParent, 'demo-vault'),
      // Each journey compares its copy with an exact starting inventory.
      // Keep midnight creation separate from those checks and exercise the
      // toggle explicitly in the setup journey.
      vaults: {
        [join(canonicalParent, 'demo-vault')]: { autoCreateDaily: false },
        [join(canonicalParent, 'plugins-vault')]: { autoCreateDaily: false },
        [join(canonicalParent, 'starter-vault')]: { autoCreateDaily: false },
        [join(canonicalParent, 'periodic-vault')]: { complete: true, autoCreateDaily: false, periodic: PERIODIC },
        [join(canonicalParent, 'library-calendar-vault')]: { complete: true, autoCreateDaily: false, periodic: PERIODIC },
        [join(canonicalParent, 'preferences-vault')]: { complete: true, autoCreateDaily: false, periodic: PERIODIC },
        [join(canonicalParent, 'business-vault')]: { complete: true, autoCreateDaily: false, periodic: PERIODIC,
          languageReview: { enabled: true, provider: 'codex', model: 'test' } },
        [join(canonicalParent, 'bases-vault')]: { complete: true, autoCreateDaily: false, periodic: PERIODIC },
        [join(canonicalParent, 'base-files-vault')]: { complete: true, autoCreateDaily: false, periodic: PERIODIC },
        [join(canonicalParent, 'language-vault')]: { complete: true, autoCreateDaily: false, periodic: rememberPeriodic(DEFAULT_PERIODIC, PERIODIC) },
        [join(canonicalParent, 'filters-vault')]: { complete: true, autoCreateDaily: false, periodic: PERIODIC },
        [join(canonicalParent, 'big-vault')]: { complete: true, autoCreateDaily: false, periodic: DEFAULT_PERIODIC },
      },
    }),
  );
  // A generated vault for the graph's 2,000-note check, beside the copy so it goes with it.
  if (needsSpec('./specs/graph-2000.e2e.ts')) makeBigVault(join(parent, 'big-vault'));
  if (needsSpec('./specs/setup.e2e.ts')) mkdirSync(join(parent, 'starter-vault'));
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

const allCapabilities: TauriCapabilities[] = [
  launch(4445, './specs/no-vault.e2e.ts', []),
  launch(4446, './specs/vault-error.e2e.ts', ['--vault', join(tmpdir(), 'epizen-no-such-vault')]),
  launch(4447, './specs/vault-notes.e2e.ts', ['--vault', vaultCopy()]),
  launch(4458, './specs/vault-periodic.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'periodic-vault')]),
  launch(4459, './specs/vault-library-calendar.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'library-calendar-vault')]),
  launch(4448, './specs/graph-2000.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'big-vault')]),
  launch(4450, './specs/preferences.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'preferences-vault')]),
  launch(4460, './specs/business.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'business-vault')]),
  launch(4451, './specs/bases.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'bases-vault')]),
  launch(4452, './specs/base-files.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'base-files-vault')]),
  launch(4453, './specs/plugins.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'plugins-vault')]),
  launch(4455, './specs/library-filters.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'filters-vault')]),
  launch(4449, './specs/setup.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'starter-vault')]),
  launch(4456, './specs/vault-manager.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'Field Notes')]),
  launch(4457, './specs/language.e2e.ts', ['--vault', join(dirname(vaultCopy()), 'language-vault')]),
];

export const config: WebdriverIO.Config = {
  runner: 'local',
  specs: ['./specs/**/*.e2e.ts'],
  maxInstances: 1,
  capabilities: activeSpecs
    ? allCapabilities.filter((cap) => {
        const specs = (cap as Record<string, unknown>)['wdio:specs'] as string[] | undefined;
        return Boolean(specs?.some((spec) => activeSpecs.has(spec)));
      })
    : allCapabilities,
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
  // Display selection and floating window ordering run once per spec window in
  // prepareWindow's Mocha before hook. Here we only recover from a failed
  // secondary-window journey (prompt or tray) that could leave WebDriver targeting it.
  async beforeTest() {
    if (await browser.getWindowHandle() !== 'main') await browser.switchToWindow('main');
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
