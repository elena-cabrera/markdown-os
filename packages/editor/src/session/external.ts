import { Fragment } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";
import { deferredIfLoaded } from "../deferred.ts";
import { patchFromText } from "../markdown/index.ts";
import { setSource } from "./source-plugin.ts";

/**
 * A transaction that turns `state.doc` into the document of `text`. Only the top-level blocks
 * that differ are touched, and once the deferred editing code has loaded, in them only what
 * differs, so the caret, the selection and the undo history survive. The blocks kept stay bound
 * to the new text, so serializing gives `text` back exactly.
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
    const nodes = Fragment.from(patch.nodes);
    if (!deferredIfLoaded()?.fineChange(tr, doc, from, to, nodes, patch.source))
      tr.replaceWith(from, to, nodes);
  }
  return setSource(tr, patch.source);
}
