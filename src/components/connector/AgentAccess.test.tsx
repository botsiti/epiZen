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

describe('AgentAccess one-click Codex setup', () => {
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
    await user.selectOptions(screen.getByLabelText('Profile'), 'default');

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

  it('shows errors with retry and keeps non-Codex Copy-only tabs unchanged', async () => {
    const user = userEvent.setup();
    setupAgentClientMock
      .mockRejectedValueOnce(new Error('Install Codex CLI, then try again or use Copy command.'))
      .mockResolvedValueOnce({
        client: 'codex',
        profile: 'compact',
        outcome: 'already_configured',
        destination: 'Codex CLI (~/.codex)',
        summary: 'Codex is already set up for Epizen’s Compact (3-tool) profile.',
      } satisfies SetupAgentClientResult);

    renderAgentAccess();
    await user.click(screen.getByRole('tab', { name: 'Codex' }));
    await user.click(screen.getByRole('button', { name: 'Set up in Codex' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Install Codex CLI, then try again or use Copy command.');

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Codex is already set up for Epizen’s Compact (3-tool) profile.');

    await user.click(screen.getByRole('tab', { name: 'Claude Code' }));
    expect(screen.queryByRole('button', { name: /Set up in/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy command' })).toBeVisible();

    await user.click(screen.getByRole('tab', { name: 'Local ChatGPT' }));
    expect(screen.queryByRole('button', { name: /Set up in/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy command' })).toBeVisible();
  });
});
