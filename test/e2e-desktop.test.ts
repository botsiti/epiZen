import { expect, it } from 'vitest';
import { assertTestDesktop } from '../e2e/desktop';

it('allows visible journeys on a hosted Mac or a dedicated test session', () => {
  expect(() => assertTestDesktop({ GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' })).not.toThrow();
  expect(() => assertTestDesktop({ EPIZEN_ISOLATED_DESKTOP: '1' })).not.toThrow();
});

it('keeps shared desktops protected regardless of display name or partial CI markers', () => {
  for (const env of [{}, { EPIZEN_TEST_DISPLAY: 'builtin' }, { EPIZEN_ISOLATED_DESKTOP: '0' },
    { GITHUB_ACTIONS: 'true' }, { RUNNER_ENVIRONMENT: 'github-hosted' },
    { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'self-hosted' }]) {
    expect(() => assertTestDesktop(env)).toThrow('No test windows were opened');
  }
});
