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
    // The code can arrive between this render and the effect, so the effect trusts the state.
    const [ready, setReady] = useState(Loaded !== null);
    useEffect(() => {
      if (!ready) void load().then(() => setReady(true));
    }, []);
    return Loaded ? <Loaded {...props} /> : null;
  }
  return Object.assign(Lazy, { load });
}
