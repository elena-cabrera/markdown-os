import { Plugin, TextSelection } from "prosemirror-state";
import { schema } from "../schema.ts";
import { textBesideSelectedBlock } from "./block-keys.ts";

/**
 * Keeps the end of the document and selected blocks writable without storing empty
 * paragraphs: typing on a selected block starts a paragraph after it, and a click below the
 * last block adds a paragraph there when that block is not one you can type in.
 */
export function blocksPlugin() {
  return new Plugin({
    props: {
      handleTextInput(view, _from, _to, text) {
        const tr = textBesideSelectedBlock(view.state, text);
        if (!tr) return false;
        view.dispatch(tr);
        return true;
      },
      handleDOMEvents: {
        mousedown(view, event) {
          if (event.target !== view.dom || event.button !== 0) return false;
          const last = view.dom.lastElementChild;
          if (!last || event.clientY <= last.getBoundingClientRect().bottom) return false;
          const { doc } = view.state;
          const end = doc.content.size;
          event.preventDefault();
          const tr = view.state.tr;
          if (doc.lastChild?.type !== schema.nodes.paragraph)
            tr.insert(end, schema.nodes.paragraph.create());
          view.dispatch(
            tr.setSelection(TextSelection.create(tr.doc, tr.doc.content.size - 1)).scrollIntoView(),
          );
          view.focus();
          return true;
        },
      },
    },
  });
}
