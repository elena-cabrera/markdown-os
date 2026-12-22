import { redo, undo } from "prosemirror-history";
import type { Command } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { EditorContext } from "../context.ts";
import { schema } from "../schema.ts";
import type { EditorCommand } from "../types.ts";
import { removeFormat, toggleBlockquote, toggleHeading, toggleList } from "./blocks.ts";
import { toggleCode } from "./code.ts";
import {
  insertHorizontalRule,
  insertMath,
  insertMermaid,
  insertTable,
  insertTaskList,
} from "./insert.ts";
import { promptInsertImage, promptInsertLink } from "./link.ts";
import { toggleMarkSmart } from "./marks.ts";

const { marks, nodes } = schema;

/** Checklist: toggles tasks in a list, wraps a paragraph with text, or inserts a new task list. */
const taskList: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if (
    $from.parent.type === nodes.paragraph &&
    $from.parent.content.size === 0 &&
    $from.depth === 1
  ) {
    return insertTaskList(state, dispatch);
  }
  return toggleList("task")(state, dispatch);
};

const commands: Record<Exclude<EditorCommand, "link" | "image">, Command> = {
  bold: toggleMarkSmart(marks.strong),
  italic: toggleMarkSmart(marks.em),
  strike: toggleMarkSmart(marks.strike),
  code: toggleCode,
  h1: toggleHeading(1),
  h2: toggleHeading(2),
  h3: toggleHeading(3),
  removeFormat,
  blockquote: toggleBlockquote,
  math: insertMath,
  bulletList: toggleList("bullet"),
  orderedList: toggleList("ordered"),
  taskList,
  table: insertTable,
  horizontalRule: insertHorizontalRule,
  mermaid: insertMermaid,
  undo,
  redo,
};

export function commandFor(name: Exclude<EditorCommand, "link" | "image">): Command {
  return commands[name];
}

export function runCommand(view: EditorView, context: EditorContext, name: EditorCommand) {
  if (name === "link") {
    void promptInsertLink(view, context);
    return;
  }
  if (name === "image") {
    void promptInsertImage(view, context);
    return;
  }
  commands[name](view.state, view.dispatch, view);
  view.focus();
}
