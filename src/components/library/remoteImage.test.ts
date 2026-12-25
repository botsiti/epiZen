import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookupImage } from '../../lib/api';
import {
  clearRemoteImageCache,
  REMOTE_IMAGE_MAX_BYTES,
  REMOTE_IMAGE_MAX_ENTRIES,
  remoteImage,
} from './remoteImage';

vi.mock('../../lib/api', () => ({
  lookupImage: vi.fn(),
  lookupJson: vi.fn(),
}));

describe('remoteImage bounded LRU cache', () => {
  afterEach(() => {
    clearRemoteImageCache();
    vi.restoreAllMocks();
    vi.mocked(lookupImage).mockReset();
  });

  it('evicts least-recently-used Object URLs beyond the entry cap and revokes them', async () => {
    let seq = 0;
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:cover-${++seq}`);
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.mocked(lookupImage).mockImplementation(() => Promise.resolve(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer));

    for (let i = 0; i < REMOTE_IMAGE_MAX_ENTRIES; i += 1) {
      await remoteImage(`https://covers.example.com/${i}.jpg`);
    }
    expect(createSpy).toHaveBeenCalledTimes(REMOTE_IMAGE_MAX_ENTRIES);
    expect(revokeSpy).not.toHaveBeenCalled();

    // Touch entry 0 so entry 1 becomes the LRU candidate.
    expect(await remoteImage('https://covers.example.com/0.jpg')).toBe('blob:cover-1');
    expect(lookupImage).toHaveBeenCalledTimes(REMOTE_IMAGE_MAX_ENTRIES);

    // Adding one more entry evicts entry 1 (blob:cover-2), NOT entry 0.
    await remoteImage('https://covers.example.com/overflow.jpg');
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith('blob:cover-2');

    // Clear revokes all remaining cached Object URLs.
    clearRemoteImageCache();
    expect(revokeSpy).toHaveBeenCalledTimes(REMOTE_IMAGE_MAX_ENTRIES + 1);
  });

  it('evicts oldest Object URLs when cached blob bytes exceed the byte budget', async () => {
    let seq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:big-${++seq}`);
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const chunk = new Uint8Array(Math.floor(REMOTE_IMAGE_MAX_BYTES / 2) + 1024).buffer;
    vi.mocked(lookupImage).mockResolvedValue(chunk);

    const first = await remoteImage('https://covers.example.com/a.jpg');
    const second = await remoteImage('https://covers.example.com/b.jpg');
    expect(first).toBe('blob:big-1');
    expect(second).toBe('blob:big-2');
    expect(revokeSpy).toHaveBeenCalledWith('blob:big-1');
  });

  it('caches mzstatic cover previews and retries cleanly after a transient failure', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mzstatic-1');
    const url = 'https://is1-ssl.mzstatic.com/image/thumb/Music124/v4/aa/bb/cc/600x600bb.jpg';
    vi.mocked(lookupImage)
      .mockRejectedValueOnce(new Error('the service is busy'))
      .mockResolvedValueOnce(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer);

    expect(await remoteImage(url)).toBeUndefined();
    expect(await remoteImage(url)).toBe('blob:mzstatic-1');
    expect(lookupImage).toHaveBeenCalledTimes(2);
  });
});
