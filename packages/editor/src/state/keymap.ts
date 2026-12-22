import {
  baseKeymap,
  chainCommands,
  deleteSelection,
  exitCode,
  joinBackward,
  joinForward,
  selectNodeBackward,
  selectNodeForward,
} from "prosemirror-commands";
import { redo, undo } from "prosemirror-history";
import { undoInputRule } from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import { liftListItem, sinkListItem, splitListItem } from "prosemirror-schema-list";
import type { Command } from "prosemirror-state";
import { promptInsertLink } from "../commands/link.ts";
import { commandFor } from "../commands/run.ts";
import type { EditorContext } from "../context.ts";
import { schema } from "../schema.ts";
import { enterInCell, shiftTabInCell, tabInCell } from "../tables/table-commands.ts";
import { isMac } from "../ui/shortcuts.ts";
import {
  backspaceInListStart,
  backspaceNearBlock,
  deleteNearBlock,
  enterBesideBlock,
  escapeBlock,
  exitCodeOnTripleEnter,
  exitCodeVertically,
  indentCode,
} from "./block-keys.ts";

const { list_item, hard_break, bullet_list, ordered_list } = schema.nodes;

/** Split a list item; a task item continues as an unchecked task. */
const enterInList: Command = (state, dispatch, view) => {
  const { $from } = state.selection;
  const item = $from.depth >= 2 ? $from.node(-1) : null;
  if (item?.type !== list_item) return false;
  const attrs = item.attrs.checked === null ? undefined : { checked: false };
  return splitListItem(list_item, attrs)(state, dispatch, view);
};

const hardBreak: Command = (state, dispatch) => {
  if (state.selection.$from.parent.type.spec.code) return false;
  dispatch?.(state.tr.replaceSelectionWith(hard_break.create({ markup: "\\" })).scrollIntoView());
  return true;
};

/**
 * Tab in a list item: indent it. A list created for it takes the marker and spacing of the list
 * around it (`*` stays `*`), instead of the schema defaults.
 */
const sinkKeepingStyle: Command = (state, dispatch) =>
  sinkListItem(list_item)(
    state,
    dispatch &&
      ((tr) => {
        const { $from } = tr.selection;
        for (let depth = $from.depth; depth > 2; depth--) {
          const inner = $from.node(depth);
          const outer = $from.node(depth - 2);
          if (inner.type !== bullet_list && inner.type !== ordered_list) continue;
          if (inner.attrs.sid === null && outer.type === inner.type) {
            const { marker, delim, tight } = outer.attrs;
            const style = inner.type === ordered_list ? { delim, tight } : { marker, tight };
            tr.setNodeMarkup($from.before(depth), null, { ...inner.attrs, ...style });
          }
          break;
        }
        dispatch(tr);
      }),
  );

/** In a list, Tab never moves focus out of the editor, even when the item cannot indent. */
const stayInList: Command = (state) => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--)
    if ($from.node(depth).type === list_item) return true;
  return false;
};

export function editorKeymap(context: EditorContext) {
  const keys: Record<string, Command> = {
    Enter: chainCommands(enterInCell, enterBesideBlock, exitCodeOnTripleEnter, enterInList),
    "Shift-Enter": hardBreak,
    "Mod-Enter": exitCode,
    Backspace: chainCommands(
      undoInputRule,
      deleteSelection,
      backspaceInListStart(liftListItem(list_item)),
      backspaceNearBlock,
      joinBackward,
      selectNodeBackward,
    ),
    Delete: chainCommands(deleteSelection, deleteNearBlock, joinForward, selectNodeForward),
    Tab: chainCommands(tabInCell, indentCode(1), sinkKeepingStyle, stayInList),
    "Shift-Tab": chainCommands(shiftTabInCell, indentCode(-1), liftListItem(list_item), stayInList),
    Escape: escapeBlock,
    ArrowDown: exitCodeVertically(1),
    ArrowUp: exitCodeVertically(-1),
    "Mod-b": commandFor("bold"),
    "Mod-i": commandFor("italic"),
    "Mod-Shift-x": commandFor("strike"),
    "Mod-e": commandFor("code"),
    "Mod-k": (_state, dispatch, view) => {
      if (dispatch && view) void promptInsertLink(view, context);
      return true;
    },
    "Mod-Alt-1": commandFor("h1"),
    "Mod-Alt-2": commandFor("h2"),
    "Mod-Alt-3": commandFor("h3"),
    "Mod-Shift-7": commandFor("orderedList"),
    "Mod-Shift-8": commandFor("bulletList"),
    "Mod-z": undo,
    "Mod-Shift-z": redo,
  };
  if (!isMac) keys["Mod-y"] = redo;
  return [keymap(keys), keymap(baseKeymap)];
}
