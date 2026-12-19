import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from "react";

export function lazySurface<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  { suspense = true }: { suspense?: boolean } = {},
) {
  let pending: ReturnType<typeof load> | undefined;
  let loaded: ComponentType<Props> | undefined;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const snapshot = () => loaded;
  const preload = () => {
    pending ??= load()
      .then((module) => {
        loaded = module.default;
        for (const listener of [...listeners]) listener();
        return module;
      })
      .catch((error: unknown) => {
        pending = undefined;
        throw error;
      });
    return pending;
  };
  const Surface = lazy(preload);
  function ReadySurface(props: Props) {
    // EXTERNAL(React): Continuous streaming state updates can starve React Suspense retry
    // commits for newly resolved lazy components, requiring useSyncExternalStore for
    // synchronous readiness.
    const Component = useSyncExternalStore(subscribe, snapshot, snapshot);
    const [error, setError] = useState<{ value: unknown } | null>(null);
    useEffect(() => {
      if (Component) return;
      let active = true;
      void preload().catch((caught: unknown) => {
        if (active) setError({ value: caught });
      });
      return () => {
        active = false;
      };
    }, [Component]);
    if (error) throw error.value;
    return (
      <Suspense fallback={null}>
        {Component ? <Component {...props} /> : null}
      </Suspense>
    );
  }
  function LazySurface(props: Props) {
    return suspense ? <ReadySurface {...props} /> : <Surface {...props} />;
  }
  return Object.assign(LazySurface, { preload });
}
