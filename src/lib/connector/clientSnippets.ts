export type ClientId = 'claude-desktop' | 'claude-code' | 'codex' | 'cursor' | 'chatgpt-local';
export type ConnectorProfile = 'default' | 'compact';

export interface ClientSnippet {
  id: ClientId;
  label: string;
  format: 'json' | 'shell';
  note: string;
  code: string;
}

export const DEFAULT_ADAPTER_PATH = '/Applications/Epizen.app/Contents/Resources/connector/plugins/epizen/epizen.py';
export const DEFAULT_CONNECTOR_DIR = '/Applications/Epizen.app/Contents/Resources/connector';

function shellQuote(value: string): string {
  return `"${value.replace(/(["\\$`])/g, '\\$1')}"`;
}

/**
 * Generates copy-ready local MCP configuration snippets for supported desktop hosts.
 * Contains no vault paths, credentials, tokens, or personal settings.
 */
export function buildClientSnippet(
  client: ClientId,
  profile: ConnectorProfile,
  adapterPath = DEFAULT_ADAPTER_PATH,
  connectorDir = DEFAULT_CONNECTOR_DIR,
): ClientSnippet {
  const args = profile === 'compact' ? ['-I', adapterPath, '--profile', 'compact'] : ['-I', adapterPath];
  const mcpJson = JSON.stringify(
    { mcpServers: { epizen: { command: 'python3', args } } },
    null,
    2,
  );
  const stdioCmd = ['python3', '-I', shellQuote(adapterPath), ...(profile === 'compact' ? ['--profile', 'compact'] : [])].join(' ');

  switch (client) {
    case 'claude-desktop':
      return {
        id: 'claude-desktop',
        label: 'Claude Desktop',
        format: 'json',
        note: 'Add to claude_desktop_config.json under mcpServers, then restart Claude Desktop.',
        code: mcpJson,
      };
    case 'claude-code':
      return {
        id: 'claude-code',
        label: 'Claude Code',
        format: 'shell',
        note: 'Run in your terminal to register Epizen as a local stdio MCP server.',
        code: `claude mcp add --transport stdio epizen -- ${stdioCmd}`,
      };
    case 'codex':
      return {
        id: 'codex',
        label: 'Codex',
        format: 'shell',
        note: profile === 'compact'
          ? 'Register the opt-in 3-tool compact profile directly as a local stdio MCP server (do not register both profiles together).'
          : 'Install the bundled Epizen local plugin marketplace, then confirm with codex mcp list.',
        code: profile === 'compact'
          ? `codex mcp add epizen -- ${stdioCmd}`
          : [
              `codex plugin marketplace add ${shellQuote(connectorDir)}`,
              'codex plugin add epizen@epizen-local',
              'codex mcp list',
            ].join('\n'),
      };
    case 'cursor':
      return {
        id: 'cursor',
        label: 'Cursor',
        format: 'json',
        note: 'Add to ~/.cursor/mcp.json (or project .cursor/mcp.json) under mcpServers.',
        code: mcpJson,
      };
    case 'chatgpt-local':
      return {
        id: 'chatgpt-local',
        label: 'Local ChatGPT',
        format: 'shell',
        note: 'Local Mac desktop Work mode only (uses this Mac’s local socket; does not expose a network port).',
        code: profile === 'compact'
          ? stdioCmd
          : `Marketplace directory: ${connectorDir}\nStdio command: ${stdioCmd}`,
      };
  }
}

export const CLIENT_IDS: readonly ClientId[] = [
  'claude-desktop',
  'claude-code',
  'codex',
  'cursor',
  'chatgpt-local',
];
