import { useLayoutEffect, useState, type ComponentType, type ReactNode } from 'react';

/**
 * Route modules are local files in the desktop bundle. Show them as soon as the
 * import resolves, without waiting to reveal a Suspense fallback. A pending
 * import is shared by simultaneous consumers. A failed import stays retryable
 * through the surrounding screen's ErrorBoundary. No user state is cached here.
 */
export function loadScreen<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  fallback?: (props: Props) => ReactNode,
) {
  let loaded: ComponentType<Props> | undefined;
  let pending: Promise<ComponentType<Props>> | undefined;
  function request() {
    pending ??= load().then(component => {
      loaded = component;
      return loaded;
    }).catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
    return pending;
  }
  return function ScreenHost(props: Props) {
    const [Screen, setScreen] = useState(() => loaded);
    const [problem, fail] = useState<Error>();
    useLayoutEffect(() => {
      if (Screen) return;
      let active = true;
      void request().then(component => {
        if (active) setScreen(() => component);
      }).catch((error: unknown) => {
        if (active) fail(error instanceof Error ? error : new Error(String(error)));
      });
      return () => { active = false; };
    }, [Screen]);
    if (problem) throw problem;
    if (Screen) return <Screen {...props}/>;
    return fallback?.(props) ?? null;
  };
}
