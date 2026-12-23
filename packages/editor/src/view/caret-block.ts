import { type EditorState, Plugin } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

function caretBlock(state: EditorState): DecorationSet {
  const { $head } = state.selection;
  if ($head.depth === 0) return DecorationSet.empty;
  const from = $head.before(1);
  const node = state.doc.child($head.index(0));
  return DecorationSet.create(state.doc, [
    Decoration.node(from, from + node.nodeSize, { class: "md-caret-block" }),
  ]);
}

/**
 * Marks the top-level block that holds the caret. Chromium can lose the caret in a block with
 * `content-visibility: auto` that was just re-rendered, so that block is always fully rendered.
 */
export function caretBlockPlugin() {
  return new Plugin<DecorationSet>({
    state: {
      init: (_, state) => caretBlock(state),
      apply: (tr, set, _, state) => (tr.docChanged || tr.selectionSet ? caretBlock(state) : set),
    },
    props: {
      decorations(state) {
        return this.getState(state);
      },
    },
  });
}
