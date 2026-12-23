import { type EditorState, Plugin, PluginKey, type Transaction } from "prosemirror-state";
import type { SourceMap as Source } from "../markdown/index.ts";

const key = new PluginKey<Source>("source");

/** Carries the parsed file's source with each editor state, so states serialise on their own. */
export function sourcePlugin() {
  return new Plugin<Source>({
    key,
    state: {
      init: (config) => (config as { source?: Source }).source as Source,
      apply: (tr, source) => (tr.getMeta(key) as Source | undefined) ?? source,
    },
  });
}

export function sourceOf(state: EditorState): Source {
  return key.getState(state) as Source;
}

export function setSource(tr: Transaction, source: Source): Transaction {
  return tr.setMeta(key, source);
}
