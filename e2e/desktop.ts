/** Visible WebDriver journeys run on a dedicated Mac session. A monitor or
 * Space number alone cannot tell us whether someone is using the desktop. */
export function assertTestDesktop(env: NodeJS.ProcessEnv = process.env) {
  const hosted = env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted';
  if (hosted || env.EPIZEN_ISOLATED_DESKTOP === '1') return;
  throw new Error(
    'No test windows were opened. Run full-check.yml on a hosted Mac for visible journeys, ' +
    'or npm run smoke:local for a hidden production check. Reserve EPIZEN_ISOLATED_DESKTOP=1 for a dedicated test session.',
  );
}
