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
});
