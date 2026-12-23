type Serializer = typeof import("./markdown/serialize.ts");

let loaded: Serializer | null = null;
let loading: Promise<Serializer> | null = null;

/**
 * The markdown writer. Showing and editing a document never needs it, so it is not part of the
 * startup code: it loads on the first save or copy, or when the editor preloads.
 */
export function loadSerializer(): Promise<Serializer> {
  loading ??= import("./markdown/serialize.ts").then((module) => {
    loaded = module;
    return module;
  });
  return loading;
}

/** The writer if it has loaded, for callers that cannot wait (a copy event). */
export function serializerIfLoaded(): Serializer | null {
  return loaded;
}
