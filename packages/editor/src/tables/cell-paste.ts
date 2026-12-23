import { Slice } from "prosemirror-model";
import { Plugin } from "prosemirror-state";
import { markdownIn } from "../clipboard/clipboard.ts";
import { cellContent } from "./cell-content.ts";
import { tableDepth } from "./table-support.ts";

/**
 * A paste in a table cell that is not cells puts its text in the cell: blocks would split the
 * table, leaving a part with no header row. Pasted files go to the clipboard plugin.
 */
export function cellPastePlugin() {
  return new Plugin({
    props: {
      handlePaste(view, event, slice) {
        if (!tableDepth(view.state.selection.$from) || event.clipboardData?.files.length)
          return false;
        const inline = new Slice(
          cellContent(markdownIn(event, view.state.selection) ?? slice.content),
          0,
          0,
        );
        view.dispatch(view.state.tr.replaceSelection(inline).scrollIntoView());
        return true;
      },
    },
  });
}
