import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

const originalMatchMediaDescriptor = Object.getOwnPropertyDescriptor(window, 'matchMedia');

function mockDesktop720Viewport() {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query.includes('max-width: 767px'),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('v0.34 combined desktop + mobile-guard + triage integration', () => {
  afterEach(async () => {
    await act(async () => {
      cleanup();
      await Promise.resolve();
    });
    clearMocks();
    vi.useRealTimers();
    if (originalMatchMediaDescriptor) {
      Object.defineProperty(window, 'matchMedia', originalMatchMediaDescriptor);
    } else {
      Reflect.deleteProperty(window, 'matchMedia');
    }
  });

  it('keeps a 720px fine-pointer desktop window in desktop Sidebar with Triage Inbox wired', async () => {
    mockDesktop720Viewport();
    const root = '/fixture/v034-demo';
    const inboxPath = 'Inbox/Raw Idea.md';
    const inboxText = '---\ntags: [idea]\n---\n\nA raw fleeting thought to triage.\n';
    const saved = {
      lastVault: root,
      vaults: { [root]: { complete: true } },
    };

    mockIPC((command) => {
      switch (command) {
        case 'platform_info':
          return { os: 'macos', isMobile: false };
        case 'vault_status':
          return { state: 'open', root, name: 'Demo' };
        case 'read_vault_snapshot':
          return {
            files: [{ path: inboxPath, kind: 'note', created: Date.UTC(2026, 11, 20), modified: Date.UTC(2026, 11, 20), size: inboxText.length }],
            notes: [{ path: inboxPath, text: inboxText }],
            folders: ['Inbox'],
          };
        case 'list_files':
          return [{ path: inboxPath, kind: 'note', created: Date.UTC(2026, 11, 20), modified: Date.UTC(2026, 11, 20), size: inboxText.length }];
        case 'read_all_notes':
          return [{ path: inboxPath, text: inboxText }];
        case 'list_folders':
          return ['Inbox'];
        case 'list_wallpapers':
          return [];
        case 'get_settings':
          return saved;
      }
    }, { shouldMockEvents: true });

    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.scrollTo = vi.fn();

    const user = userEvent.setup();
    render(<App />);

    // Desktop Sidebar renders (not MobileShell) and shows the Triage Inbox button with live count.
    const triageButton = await screen.findByTestId('open-triage-inbox');
    expect(await screen.findByTestId('sidebar-triage-count')).toHaveTextContent('1');
    expect(screen.queryByRole('navigation', { name: 'Mobile navigation' })).toBeNull();

    // Clicking Triage Inbox navigates into the Triage view with the inbox item ready to triage.
    await user.click(triageButton);
    expect(await screen.findByText(/A raw fleeting thought to triage\./)).toBeInTheDocument();
  });

  it('applies Library templates on New Note in Rating/music and opens card view, while plain notes stay empty in editor', async () => {
    // The test vault contains a 2026 overview. Its template should link to the
    // year the note was created, regardless of the year the suite runs in.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 24, 12));
    const root = '/fixture/v034-library-template';
    const created: { path: string; text: string }[] = [];
    const mocPath = 'Rating/music/00. Music 2026 MOC.md';
    const mocText = '# Music 2026\n';
    const saved = {
      lastVault: root,
      vaults: { [root]: { complete: true } },
    };

    mockIPC((command, args) => {
      switch (command) {
        case 'platform_info':
          return { os: 'macos', isMobile: false };
        case 'vault_status':
          return { state: 'open', root, name: 'Demo' };
        case 'read_vault_snapshot':
          return {
            files: [{ path: mocPath, kind: 'note', created: Date.UTC(2026, 0, 1), modified: Date.UTC(2026, 0, 1), size: mocText.length }],
            notes: [{ path: mocPath, text: mocText }],
            folders: ['Inbox', 'Rating', 'Rating/music'],
          };
        case 'list_files':
          return [{ path: mocPath, kind: 'note', created: Date.UTC(2026, 0, 1), modified: Date.UTC(2026, 0, 1), size: mocText.length }];
        case 'read_all_notes':
          return [{ path: mocPath, text: mocText }];
        case 'list_folders':
          return ['Inbox', 'Rating', 'Rating/music'];
        case 'list_wallpapers':
          return [];
        case 'get_settings':
          return saved;
        case 'create_note': {
          const payload = args as { path: string; text: string };
          created.push({ path: payload.path, text: payload.text });
          return undefined;
        }
        case 'read_note': {
          const payload = args as { path: string };
          const found = created.find((item) => item.path === payload.path);
          return found ? found.text : mocText;
        }
      }
    }, { shouldMockEvents: true });

    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.scrollTo = vi.fn();

    const user = userEvent.setup();
    render(<App />);

    // Open New Note via sidebar button.
    const newNoteButton = await screen.findByTestId('new-note-button');
    await user.click(newNoteButton);
    await screen.findByTestId('new-note');

    // Create a music album note in Rating/music -> applies album template and opens card view directly.
    await user.selectOptions(screen.getByTestId('new-note-folder'), 'Rating/music');
    expect(screen.getByTestId('new-note-template-hint')).toHaveTextContent('Music album template will be applied');
    await user.type(screen.getByTestId('new-note-name'), 'ファンファーレ');
    await user.click(screen.getByTestId('new-note-create'));

    expect(await screen.findByTestId('media-page')).toBeInTheDocument();
    const albumNote = created.find((item) => item.path === 'Rating/music/ファンファーレ.md');
    expect(albumNote).toBeDefined();
    expect(albumNote?.text).toContain('Artist:');
    expect(albumNote?.text).toContain('rating:');
    expect(albumNote?.text).toMatch(/addedAt: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})/);
    expect(albumNote?.text).toContain('[[00. Music 2026 MOC|music 2026]]');

    // Creating a plain note in Inbox writes empty text and opens in Markdown editor.
    await user.click(screen.getByTestId('new-note-button'));
    await screen.findByTestId('new-note');
    await user.selectOptions(screen.getByTestId('new-note-folder'), 'Inbox');
    expect(screen.queryByTestId('new-note-template-hint')).toBeNull();
    await user.type(screen.getByTestId('new-note-name'), 'Scratch');
    await user.click(screen.getByTestId('new-note-create'));

    await screen.findByTestId('editor');
    expect(created.find((item) => item.path === 'Inbox/Scratch.md')).toEqual({ path: 'Inbox/Scratch.md', text: '' });
  });
});
