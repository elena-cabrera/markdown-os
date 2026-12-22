import { GapCursor } from "prosemirror-gapcursor";
import type { Node, ResolvedPos } from "prosemirror-model";
import {
  type Command,
  type EditorState,
  NodeSelection,
  Selection,
  TextSelection,
} from "prosemirror-state";
import { schema } from "../schema.ts";

const { paragraph, code_block, list_item } = schema.nodes;

/** A selected block (atom, table, rule) as opposed to an inline node or text. */
function selectedBlock(selection: Selection): NodeSelection | null {
  return selection instanceof NodeSelection && selection.node.isBlock ? selection : null;
}

function paragraphAt(pos: number): Command {
  return (state, dispatch) => {
    if (!dispatch) return true;
    const tr = state.tr.insert(pos, paragraph.create());
    dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView());
    return true;
  };
}

/** Enter on a selected block or a gap cursor: a new paragraph after the block (or at the gap). */
export const enterBesideBlock: Command = (state, dispatch) => {
  const block = selectedBlock(state.selection);
  if (block) return paragraphAt(block.to)(state, dispatch);
  if (state.selection instanceof GapCursor)
    return paragraphAt(state.selection.from)(state, dispatch);
  return false;
};

/** Escape on a selected block: put the caret right after it. In a code block: select it. */
export const escapeBlock: Command = (state, dispatch) => {
  const block = selectedBlock(state.selection);
  if (block) {
    dispatch?.(state.tr.setSelection(Selection.near(state.doc.resolve(block.to))));
    return true;
  }
  const { $from } = state.selection;
  if ($from.parent.type === code_block) {
    dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, $from.before())));
    return true;
  }
  return false;
};

function atBlockStart($pos: ResolvedPos, empty: boolean): boolean {
  return empty && $pos.parentOffset === 0;
}

/** Blocks that Backspace and Delete select first instead of merging into or deleting at once. */
function selectsFirst(node: Node | null | undefined): node is Node {
  return !!node && (node.type === code_block || (node.isBlock && node.isAtom));
}

/**
 * Backspace at the start of a block that follows a code block or an atomic block (diagram,
 * math, rule...) selects that block (a second Backspace removes it) instead of merging the
 * text into the code or deleting the block outright. An empty paragraph is simply removed.
 * An empty code block becomes a paragraph.
 */
export const backspaceNearBlock: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!atBlockStart($from, empty) || !$from.parent.isTextblock) return false;
  if ($from.parent.type === code_block && $from.parent.content.size === 0) {
    dispatch?.(state.tr.setBlockType($from.pos, $from.pos, paragraph));
    return true;
  }
  if ($from.index($from.depth - 1) === 0) return false;
  const before = $from.node($from.depth - 1).child($from.index($from.depth - 1) - 1);
  if (!selectsFirst(before)) return false;
  if (!dispatch) return true;
  const blockStart = $from.before();
  if ($from.parent.content.size === 0) {
    const tr = state.tr.delete(blockStart, $from.after());
    dispatch(tr.setSelection(Selection.near(tr.doc.resolve(blockStart), -1)).scrollIntoView());
  } else {
    dispatch(state.tr.setSelection(NodeSelection.create(state.doc, blockStart - before.nodeSize)));
  }
  return true;
};

/** Delete at the end of a block followed by a code block or an atomic block selects it. */
export const deleteNearBlock: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parentOffset !== $from.parent.content.size)
    return false;
  const parent = $from.node($from.depth - 1);
  const after: Node | null = parent.maybeChild($from.index($from.depth - 1) + 1);
  if (!selectsFirst(after) || $from.parent.type === code_block) return false;
  dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, $from.after())));
  return true;
};

/** Backspace at the very start of a list item turns it into a paragraph (outdents nested ones). */
export function backspaceInListStart(lift: Command): Command {
  return (state, dispatch, view) => {
    const { $from, empty } = state.selection;
    if (!atBlockStart($from, empty) || $from.depth < 2) return false;
    if ($from.node(-1).type !== list_item || $from.index(-1) !== 0) return false;
    return lift(state, dispatch, view);
  };
}

/**
 * Leave a code block that has no block after (or before) it: ArrowDown on its last line or
 * ArrowUp on its first line adds a paragraph there, so the caret can always get out.
 */
export function exitCodeVertically(direction: 1 | -1): Command {
  return (state, dispatch, view) => {
    const { $head, empty } = state.selection;
    if (!empty || $head.parent.type !== code_block) return false;
    const container = $head.node(-1);
    const index = $head.index(-1);
    if (direction > 0 ? index < container.childCount - 1 : index > 0) return false;
    if (view && !view.endOfTextblock(direction > 0 ? "down" : "up")) return false;
    return paragraphAt(direction > 0 ? $head.after() : $head.before())(state, dispatch);
  };
}

/** Enter on an empty last line that follows an empty line leaves the code block. */
export const exitCodeOnTripleEnter: Command = (state, dispatch) => {
  const { $head, empty } = state.selection;
  if (!empty || $head.parent.type !== code_block) return false;
  const text = $head.parent.textContent;
  if ($head.parentOffset !== text.length || !text.endsWith("\n\n")) return false;
  if (!dispatch) return true;
  const tr = state.tr.delete($head.pos - 2, $head.pos);
  const after = tr.mapping.map($head.after());
  tr.insert(after, paragraph.create());
  dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
  return true;
};

/** Tab in a code block indents by two spaces; Shift+Tab removes up to two from the line. */
export function indentCode(direction: 1 | -1): Command {
  return (state, dispatch) => {
    const { $head } = state.selection;
    if ($head.parent.type !== code_block) return false;
    if (!dispatch) return true;
    if (direction > 0) {
      dispatch(state.tr.insertText("  ").scrollIntoView());
      return true;
    }
    const text = $head.parent.textContent;
    const lineStart = text.lastIndexOf("\n", $head.parentOffset - 1) + 1;
    const spaces = /^ {1,2}/.exec(text.slice(lineStart))?.[0].length ?? 0;
    if (spaces) {
      const start = $head.start() + lineStart;
      dispatch(state.tr.delete(start, start + spaces));
    }
    return true;
  };
}

/** Typing on a selected block inserts a paragraph after it instead of replacing the block. */
export function textBesideSelectedBlock(state: EditorState, text: string) {
  const block = selectedBlock(state.selection);
  if (!block) return null;
  const tr = state.tr.insert(block.to, paragraph.create(null, schema.text(text)));
  return tr.setSelection(TextSelection.create(tr.doc, block.to + 1 + text.length)).scrollIntoView();
}
