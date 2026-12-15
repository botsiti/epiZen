import { expect, it } from 'vitest';
import { createDeck } from './ports';

it('keeps agent tools and vault paths out of the hardware protocol', async () => {
  const request = createDeck(() => ({ root: '/private' }));
  expect(await request('hello', { version: 1 })).toEqual({ version: 1, status: 'Connected' });
  expect(await request('epizen_action', { version: 1 })).toHaveProperty('error');
  expect(await request('hello', { version: 2 })).toHaveProperty('error');
});
