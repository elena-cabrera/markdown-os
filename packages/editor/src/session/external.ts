import type { EditorState, Transaction } from "prosemirror-state";
import { patchFromText } from "../markdown/index.ts";
import { setSource } from "./source-plugin.ts";

/**
 * A transaction that turns `state.doc` into the document of `text` by replacing only the
 * top-level blocks that differ, so the caret and the undo history elsewhere survive. The
 * blocks kept stay bound to the new text, so serializing gives `text` back exactly.
 */
export function externalChange(state: EditorState, text: string): Transaction {
  const { doc } = state;
  const patch = patchFromText(doc, text);
  const tr = state.tr;
  if (doc.attrs.frontmatter !== patch.frontmatter)
    tr.setDocAttribute("frontmatter", patch.frontmatter);
  if (patch.from < patch.to || patch.nodes.length) {
    let from = 0;
    for (let i = 0; i < patch.from; i++) from += doc.child(i).nodeSize;
    let to = from;
    for (let i = patch.from; i < patch.to; i++) to += doc.child(i).nodeSize;
    tr.replaceWith(from, to, patch.nodes);
  }
  return setSource(tr, patch.source);
}
