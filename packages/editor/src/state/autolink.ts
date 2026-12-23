import { Plugin, PluginKey } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { deferredIfLoaded } from "../deferred.ts";

/** Meta of a transaction that asks for the addresses at the caret to be linked. */
export const atCaret = new PluginKey("autolink");

/**
 * Typed and pasted web and e-mail addresses become the bare links reading the file would give,
 * so the file holds the address as typed rather than escaped. The links are added in the same
 * undo step as the edit. Nothing happens during IME composition: the composed words are
 * looked at once it ends.
 */
export function autolinkPlugin() {
  let editor: EditorView | null = null;
  return new Plugin({
    appendTransaction: (trs, _old, state) =>
      editor?.composing ? null : (deferredIfLoaded()?.bareLinks(trs, state) ?? null),
    props: {
      handleDOMEvents: {
        compositionend(view) {
          // The composed text may reach the document just after the event.
          setTimeout(() => {
            if (!view.isDestroyed && !view.composing)
              view.dispatch(view.state.tr.setMeta(atCaret, true));
          });
          return false;
        },
      },
    },
    view(view) {
      editor = view;
      return {
        destroy() {
          editor = null;
        },
      };
    },
  });
}
