export type ConnectorErrorCode =
  | 'stale_rev'
  | 'editing'
  | 'ambiguous'
  | 'disabled'
  | 'denied'
  | 'too_large'
  | 'scope_changed'
  | 'unavailable'
  | 'outcome_unknown'
  | 'invalid'
  | 'not_found';

export interface ConnectorErrorDetails {
  retry?: string;
  path?: string;
  rev?: string;
}

export class ConnectorError extends Error {
  readonly code: ConnectorErrorCode;
  readonly retry?: string;
  readonly path?: string;
  readonly rev?: string;

  constructor(code: ConnectorErrorCode, message: string, details: ConnectorErrorDetails = {}) {
    super(message);
    this.name = 'ConnectorError';
    this.code = code;
    this.retry = details.retry;
    this.path = details.path;
    this.rev = details.rev;
  }
}

export function isConnectorError(error: unknown): error is ConnectorError {
  return error instanceof ConnectorError;
}

export function sanitizeMessage(error: unknown, root: string): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replaceAll(root, '[vault]').slice(0, 420);
}

/**
 * Formats an error for MCP tool responses. Always preserves the `error` string
 * for v1 compatibility while attaching compact typed recovery fields when known.
 */
export function toErrorPayload(error: unknown, root: string): Record<string, unknown> {
  const message = sanitizeMessage(error, root);
  if (error instanceof ConnectorError) {
    return {
      error: message,
      code: error.code,
      ...(error.retry ? { retry: error.retry } : {}),
      ...(error.path ? { path: error.path.replaceAll(root, '[vault]') } : {}),
      ...(error.rev ? { rev: error.rev } : {}),
    };
  }
  return { error: message };
}
