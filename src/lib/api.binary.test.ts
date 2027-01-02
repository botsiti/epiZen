import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  convertFileSrc: (path: string) => path,
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(),
}));

import { assistantTranscribe, openVaultImage, saveExpensePhoto, saveMediaCover, savePastedImage, trashPastedImage } from './api';

beforeEach(() => {
  invokeMock.mockReset().mockResolvedValue('ok');
});

describe('raw binary IPC uploads', () => {
  it('scopes pasted image bytes, open and cleanup requests to the original vault', async () => {
    const root = '/fixture/Демо', notePath = 'Notes/Март.md', folder = '';
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const path = await savePastedImage(root, notePath, bytes, folder);
    const [cmd, body, opts] = invokeMock.mock.calls[0] as [string, unknown, { headers: Record<string, string> }];
    expect(cmd).toBe('save_pasted_image');
    expect(body).toBe(bytes);
    expect(JSON.parse(decodeURIComponent(opts.headers['x-epizen-meta']!))).toEqual({ root, notePath, folder });
    await openVaultImage(root, path);
    await trashPastedImage(root, path);
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'open_vault_image', { root, path });
    expect(invokeMock).toHaveBeenNthCalledWith(3, 'trash_pasted_image', { root, path });
  });

  it('sends Uint8Array directly with ASCII-safe x-epizen-meta for saveExpensePhoto and saveMediaCover', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    await saveExpensePhoto('/vaults/notes-unicode', 'Calendar/Сентябрь.md', bytes, 'Attachments/Фото');
    expect(invokeMock).toHaveBeenCalledTimes(1);
    const [cmd, body, opts] = invokeMock.mock.calls[0] as [string, unknown, { headers: Record<string, string> }];
    expect(cmd).toBe('save_expense_photo');
    expect(body).toBe(bytes);
    const header = opts.headers['x-epizen-meta']!;
    expect(/^[ -~]+$/.test(header)).toBe(true);
    expect(JSON.parse(decodeURIComponent(header))).toEqual({
      root: '/vaults/notes-unicode',
      notePath: 'Calendar/Сентябрь.md',
      folder: 'Attachments/Фото',
    });

    await saveMediaCover('/vaults/sample-vault', 'Rating/kino/_attachments/Cover #1.jpg', bytes);
    const [coverCmd, coverBody, coverOpts] = invokeMock.mock.calls[1] as [string, unknown, { headers: Record<string, string> }];
    expect(coverCmd).toBe('save_media_cover');
    expect(coverBody).toBe(bytes);
    expect(JSON.parse(decodeURIComponent(coverOpts.headers['x-epizen-meta']!))).toEqual({
      root: '/vaults/sample-vault',
      path: 'Rating/kino/_attachments/Cover #1.jpg',
    });
  });

  it('sends raw audio Uint8Array for assistantTranscribe without Array.from serialization', async () => {
    const audio = new Uint8Array([0, 1, 2, 255]);
    const controller = new AbortController();
    await assistantTranscribe(audio, 'audio/mp4', controller.signal, 'codex', { provider: 'local', model: 'local' });
    const [cmd, body, opts] = invokeMock.mock.calls[0] as [string, unknown, { headers: Record<string, string> }];
    expect(cmd).toBe('assistant_transcribe');
    expect(body).toBe(audio);
    const meta = JSON.parse(decodeURIComponent(opts.headers['x-epizen-meta']!)) as Record<string, unknown>;
    expect(meta.mime).toBe('audio/mp4');
    expect(meta.provider).toBe('codex');
    expect(meta.voice).toEqual({ provider: 'local', model: 'local' });
    expect(typeof meta.requestId).toBe('string');
  });
});
