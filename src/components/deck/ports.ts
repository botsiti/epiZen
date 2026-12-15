export interface DeckHost { root: string }

export function createDeck(get: () => DeckHost) {
  return (tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    get();
    if (args.version !== 1 || !['hello', 'snapshot'].includes(tool)) return Promise.resolve({ error: 'Unsupported' });
    return Promise.resolve({ version: 1, status: 'Connected' });
  };
}
