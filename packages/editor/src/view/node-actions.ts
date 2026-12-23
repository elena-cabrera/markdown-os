import { Selection, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { schema } from "../schema.ts";

/** Delete the node at `pos` (undoable) and put the caret where it was. */
export function deleteNodeAt(view: EditorView, pos: number | undefined) {
  if (pos === undefined) return;
  const node = view.state.doc.nodeAt(pos);
  if (!node) return;
  const tr = view.state.tr.delete(pos, pos + node.nodeSize);
  if (tr.doc.childCount === 0) tr.insert(0, schema.nodes.paragraph.create());
  const $pos = tr.doc.resolve(Math.min(pos, tr.doc.content.size));
  tr.setSelection(Selection.near($pos));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

/** Insert an empty paragraph at `pos` (between blocks) and put the caret in it. */
export function insertParagraphAt(view: EditorView, pos: number) {
  const tr = view.state.tr.insert(pos, schema.nodes.paragraph.create());
  tr.setSelection(TextSelection.create(tr.doc, pos + 1));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

/** Replace the attributes of the node at `pos`, keeping the ones not given. */
export function setNodeAttrs(
  view: EditorView,
  pos: number | undefined,
  attrs: Record<string, unknown>,
) {
  if (pos === undefined) return;
  const node = view.state.doc.nodeAt(pos);
  if (!node) return;
  view.dispatch(view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, ...attrs }));
}
