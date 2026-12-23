type Deferred = typeof import("./deferred/index.ts");

let loaded: Deferred | null = null;
let loading: Promise<Deferred> | null = null;

/**
 * Editing code that showing a document does not need: keeping the caret through a change on
 * disk and linking typed addresses. It loads with the first document shown or on preload;
 * until then a change on disk replaces whole blocks and typed addresses stay text.
 */
export function loadDeferred(): Promise<Deferred> {
  loading ??= import("./deferred/index.ts").then((module) => {
    loaded = module;
    return module;
  });
  return loading;
}

export function deferredIfLoaded(): Deferred | null {
  return loaded;
}
