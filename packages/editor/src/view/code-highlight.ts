import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { languageName } from "./languages.ts";
import type { Token } from "./lazy/highlight.ts";
import { LruCache } from "./lru.ts";

interface Highlighted {
  pos: number;
  size: number;
  tokens: Token[];
}

const key = new PluginKey<DecorationSet>("code-highlight");
const cache = new LruCache<string, Token[]>(300);

/**
 * Syntax colours as inline decorations. Code blocks ask for them (`requestHighlight`) when
 * they come near the viewport and after each edit, so the cost follows what is visible and
 * edited, never the document.
 */
export function codeHighlightPlugin() {
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set) {
        set = set.map(tr.mapping, tr.doc);
        const update = tr.getMeta(key) as Highlighted | undefined;
        if (!update) return set;
        const { pos, size, tokens } = update;
        const start = pos + 1;
        set = set.remove(set.find(start, pos + size - 1));
        return set.add(
          tr.doc,
          tokens.map((token) =>
            Decoration.inline(start + token.from, start + token.to, { class: token.className }),
          ),
        );
      },
    },
    props: {
      decorations: (state) => key.getState(state),
    },
  });
}

/** Highlight the code block at `getPos()` (now if cached, else once its language loaded). */
export function requestHighlight(view: EditorView, getPos: () => number | undefined) {
  const pos = getPos();
  if (pos === undefined) return;
  const node = view.state.doc.nodeAt(pos);
  const name = node && languageName(node.attrs.info);
  if (!node || !name) return;
  const text = node.textContent;
  const cacheKey = `${name}\u0000${text}`;
  const cached = cache.get(cacheKey);
  if (cached) {
    apply(view, pos, node.nodeSize, cached);
    return;
  }
  import("./lazy/highlight.ts")
    .then(({ highlightCode }) => highlightCode(text, name))
    .then(
      (tokens) => {
        cache.set(cacheKey, tokens);
        const now = getPos();
        const current = now === undefined ? null : view.state.doc.nodeAt(now);
        if (now !== undefined && current?.textContent === text && !view.isDestroyed) {
          apply(view, now, current.nodeSize, tokens);
        }
      },
      () => {},
    );
}

function apply(view: EditorView, pos: number, size: number, tokens: Token[]) {
  view.dispatch(view.state.tr.setMeta(key, { pos, size, tokens }).setMeta("addToHistory", false));
}
