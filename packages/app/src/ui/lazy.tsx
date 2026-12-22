import type { ComponentType, JSX } from "preact";
import { useEffect, useState } from "preact/hooks";

export interface LazyComponent<P> {
  (props: P): JSX.Element | null;
  /** Load the code now; resolves when the component can render. */
  load(): Promise<unknown>;
}

/** A component whose code loads on first render or `load()`. It renders nothing until then. */
export function lazyComponent<P extends object>(
  importer: () => Promise<ComponentType<P>>,
): LazyComponent<P> {
  let Loaded: ComponentType<P> | null = null;
  let loading: Promise<unknown> | null = null;
  const load = () => {
    loading ??= importer().then((component) => {
      Loaded = component;
    });
    return loading;
  };
  function Lazy(props: P) {
    const [, setReady] = useState(false);
    useEffect(() => {
      if (!Loaded) void load().then(() => setReady(true));
    }, []);
    return Loaded ? <Loaded {...props} /> : null;
  }
  return Object.assign(Lazy, { load });
}
