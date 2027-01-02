import { expect, it } from 'vitest';
import { imageSize, resizeImageEmbed } from './imageEmbeds';

it('reads wiki and Markdown sizes without losing captions or numeric Markdown alt text', () => {
  expect(imageSize('240x180')).toEqual({ alt: '', width: 240, height: 180 });
  expect(imageSize('Evening | Coast|320')).toMatchObject({ alt: 'Evening | Coast', width: 320 });
  expect(imageSize('2026', 'markdown')).toEqual({ alt: '2026' });
  expect(imageSize('|320', 'markdown')).toMatchObject({ alt: '', width: 320 });
});

it('patches just the size, leaving image paths, captions, titles and external whitespace intact', () => {
  for (const [source, sized] of [
    ['![[media/large photo.png]]', '![[media/large photo.png|320]]'],
    ['  ![[lake.jpg|Evening]]\r\n', '  ![[lake.jpg|Evening|320]]\r\n'],
    ['![A map](<photos/route (1).png> "Title")', '![A map|320](<photos/route (1).png> "Title")'],
    ['![](tag.png)', '![|320](tag.png)'],
    ['![2026](a.png)', '![2026|320](a.png)'],
  ] as const) {
    expect(resizeImageEmbed(source, 320)).toBe(sized);
    expect(resizeImageEmbed(sized)).toBe(source);
  }
  expect(resizeImageEmbed('![[img.png\\|240x180]]', 480)).toBe('![[img.png\\|480]]');
  expect(resizeImageEmbed('![A [label] and a pipe | here|60](x.png)', 100)).toBe('![A [label] and a pipe | here|100](x.png)');
  expect(resizeImageEmbed('![one](x.png) ![two](y.png)', 300)).toBe('![one](x.png) ![two](y.png)');
});
