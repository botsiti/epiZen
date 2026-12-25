import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetupAgentClientRequest, SetupAgentClientResult } from '../../lib/api';
import { AgentAccess, AgentAccessProvider } from './AgentAccess';
import type { Host } from './ports';

const setupAgentClientMock = vi.fn<(request: SetupAgentClientRequest) => Promise<SetupAgentClientResult>>();

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    setupAgentClient: (request: SetupAgentClientRequest) => setupAgentClientMock(request),
    startAgentAccess: vi.fn().mockResolvedValue(undefined),
    stopAgentAccess: vi.fn().mockResolvedValue(undefined),
    replyToAgent: vi.fn().mockResolvedValue(undefined),
    onAgentRequest: vi.fn().mockResolvedValue(() => undefined),
    readNote: vi.fn().mockRejectedValue(new Error('not found')),
    createNote: vi.fn().mockResolvedValue(undefined),
    writeNote: vi.fn().mockResolvedValue(undefined),
  };
});

function makeHost(): Host {
  return {
    context: {
      root: '/tmp/test-vault',
      vaultName: 'Test Vault',
      today: '2026-12-25',
      texts: new Map(),
    },
    files: [],
    read: vi.fn(),
    dayOf: vi.fn(),
    notes: () => [],
    plugins: {
      calendar: false,
      daily: false,
      library: false,
      quests: false,
      timer: false,
      bases: false,
      search: false,
      habits: false,
    },
    clock: {} as Host['clock'],
    folders: [],
    file: {} as Host['file'],
    open: vi.fn(),
    navigate: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    saved: vi.fn(),
    newDayText: vi.fn().mockResolvedValue(''),
  } as unknown as Host;
}

function renderAgentAccess() {
  return render(
    <AgentAccessProvider host={makeHost()}>
      <AgentAccess />
    </AgentAccessProvider>,
  );
}

describe('AgentAccess one-click client setup', () => {
  beforeEach(() => {
    setupAgentClientMock.mockReset();
  });

  it('runs 1-click Codex setup with loading, success, and restart guidance while keeping Copy fallback', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    let resolveSetup!: (value: SetupAgentClientResult) => void;
    setupAgentClientMock.mockImplementationOnce(
      () => new Promise<SetupAgentClientResult>((resolve) => { resolveSetup = resolve; }),
    );

    renderAgentAccess();
    await user.click(screen.getByRole('tab', { name: 'Codex' }));

    expect(screen.getByText('Codex CLI (~/.codex)')).toBeVisible();
    const setupButton = screen.getByRole('button', { name: 'Set up in Codex' });
    const copyButton = screen.getByRole('button', { name: 'Copy command' });
    expect(setupButton).toBeVisible();
    expect(copyButton).toBeVisible();

    await user.click(setupButton);
    expect(screen.getByRole('button', { name: 'Setting up…' })).toBeDisabled();
    expect(setupAgentClientMock).toHaveBeenCalledWith({
      client: 'codex',
      profile: 'compact',
      replace: false,
    });

    resolveSetup({
      client: 'codex',
      profile: 'compact',
      outcome: 'configured',
      destination: 'Codex CLI (~/.codex)',
      summary: 'Set up Epizen’s Compact (3-tool) profile in Codex.',
      restartHint: 'Restart Codex to load the updated Epizen MCP server.',
    });

    await screen.findByText('Set up Epizen’s Compact (3-tool) profile in Codex.');
    expect(screen.getByText('Restart Codex to load the updated Epizen MCP server.')).toBeVisible();

    await user.click(copyButton);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toContain('codex mcp add epizen');
  });

  it('handles Codex conflicts with explicit replacement confirmation and cancellation', async () => {
    const user = userEvent.setup();
    setupAgentClientMock
      .mockResolvedValueOnce({
        client: 'codex',
        profile: 'default',
        outcome: 'conflict',
        destination: 'Codex CLI (~/.codex)',
        summary: 'Codex already has another Epizen registration.',
        conflictDetail: 'Codex already has Epizen’s Compact (3-tool) MCP server registered.',
      } satisfies SetupAgentClientResult)
      .mockResolvedValueOnce({
        client: 'codex',
        profile: 'default',
        outcome: 'conflict',
        destination: 'Codex CLI (~/.codex)',
        summary: 'Codex already has another Epizen registration.',
        conflictDetail: 'Codex already has Epizen’s Compact (3-tool) MCP server registered.',
      } satisfies SetupAgentClientResult)
      .mockResolvedValueOnce({
        client: 'codex',
        profile: 'default',
        outcome: 'replaced',
        destination: 'Codex CLI (~/.codex)',
        summary: 'Replaced the existing Codex setup with Epizen’s Default plugin (epizen@epizen-local).',
        restartHint: 'Restart Codex to load the Epizen plugin and skill.',
      } satisfies SetupAgentClientResult);

    renderAgentAccess();
    await user.click(screen.getByRole('tab', { name: 'Codex' }));
    await user.click(screen.getByRole('combobox', { name: 'Profile' }));
    await user.click(screen.getByRole('option', { name: 'Default (5 tools · v1)' }));

    await user.click(screen.getByRole('button', { name: 'Set up in Codex' }));
    await screen.findByText('Codex already has Epizen’s Compact (3-tool) MCP server registered.');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Replace existing setup' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Set up in Codex' }));
    await screen.findByRole('button', { name: 'Replace existing setup' });
    await user.click(screen.getByRole('button', { name: 'Replace existing setup' }));

    expect(setupAgentClientMock).toHaveBeenLastCalledWith({
      client: 'codex',
      profile: 'default',
      replace: true,
    });
    await screen.findByText('Replaced the existing Codex setup with Epizen’s Default plugin (epizen@epizen-local).');
  });

  it('supports Claude Desktop and Cursor setup with destination, backup notice, conflict confirm, error retry, and Copy fallback', async () => {
    const user = userEvent.setup();
    setupAgentClientMock
      .mockResolvedValueOnce({
        client: 'claude-desktop',
        profile: 'compact',
        outcome: 'conflict',
        destination: '~/Library/Application Support/Claude/claude_desktop_config.json',
        summary: 'Claude Desktop already has another epizen entry.',
        conflictDetail: 'Claude Desktop already has a differently configured mcpServers.epizen entry.',
      } satisfies SetupAgentClientResult)
      .mockResolvedValueOnce({
        client: 'claude-desktop',
        profile: 'compact',
        outcome: 'replaced',
        destination: '~/Library/Application Support/Claude/claude_desktop_config.json',
        summary: 'Replaced mcpServers.epizen in Claude Desktop with Epizen’s Compact (3-tool) profile.',
        restartHint: 'Restart Claude Desktop to load Epizen.',
        backupCreated: true,
      } satisfies SetupAgentClientResult)
      .mockRejectedValueOnce(new Error('The existing config file is not valid JSON. Fix it manually or use Copy JSON.'))
      .mockResolvedValueOnce({
        client: 'cursor',
        profile: 'default',
        outcome: 'configured',
        destination: '~/.cursor/mcp.json',
        summary: 'Added Epizen’s Default (5-tool) profile to Cursor.',
        restartHint: 'Restart Cursor (or reload MCP servers) to load Epizen.',
      } satisfies SetupAgentClientResult);

    renderAgentAccess();
    // Claude Desktop is selected by default.
    expect(screen.getByText('~/Library/Application Support/Claude/claude_desktop_config.json')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Copy JSON' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Set up in Claude Desktop' }));
    expect(setupAgentClientMock).toHaveBeenLastCalledWith({
      client: 'claude-desktop',
      profile: 'compact',
      replace: false,
    });
    await screen.findByText('Claude Desktop already has a differently configured mcpServers.epizen entry.');

    await user.click(screen.getByRole('button', { name: 'Replace existing setup' }));
    expect(setupAgentClientMock).toHaveBeenLastCalledWith({
      client: 'claude-desktop',
      profile: 'compact',
      replace: true,
    });
    await screen.findByText('Replaced mcpServers.epizen in Claude Desktop with Epizen’s Compact (3-tool) profile.');
    expect(screen.getByText('A private backup of the previous file was saved alongside it.')).toBeVisible();
    expect(screen.getByText('Restart Claude Desktop to load Epizen.')).toBeVisible();

    // Switch to Cursor + Default profile -> clears previous Claude Desktop status, handles error + retry.
    await user.click(screen.getByRole('tab', { name: 'Cursor' }));
    expect(screen.queryByText('Restart Claude Desktop to load Epizen.')).not.toBeInTheDocument();
    expect(screen.getByText('~/.cursor/mcp.json')).toBeVisible();
    await user.click(screen.getByRole('combobox', { name: 'Profile' }));
    await user.click(screen.getByRole('option', { name: 'Default (5 tools · v1)' }));

    await user.click(screen.getByRole('button', { name: 'Set up in Cursor' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The existing config file is not valid JSON.');

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(setupAgentClientMock).toHaveBeenLastCalledWith({
      client: 'cursor',
      profile: 'default',
      replace: false,
    });
    await screen.findByText('Added Epizen’s Default (5-tool) profile to Cursor.');
    expect(screen.getByText('Restart Cursor (or reload MCP servers) to load Epizen.')).toBeVisible();
  });

  it('keeps Claude Code and Local ChatGPT strictly Copy-only', async () => {
    const user = userEvent.setup();
    renderAgentAccess();

    await user.click(screen.getByRole('tab', { name: 'Claude Code' }));
    expect(screen.queryByRole('button', { name: /Set up in/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Destination:/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy command' })).toBeVisible();

    await user.click(screen.getByRole('tab', { name: 'Local ChatGPT' }));
    expect(screen.queryByRole('button', { name: /Set up in/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Destination:/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy command' })).toBeVisible();
  });
});
