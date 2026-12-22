/**
 * Right-clicks open the native menu (apps/desktop/src-tauri/src/context_menu.rs). The page says
 * what was clicked and whether Undo and Redo can act; the shell decides which items to show.
 */
import type { UndoState } from "../types.ts";
import { call } from "./ipc.ts";
import { fieldUndoState, isTextField } from "./undo-state.ts";

export interface ContextMenuRequest extends UndoState {
  editable: boolean;
  selection: boolean;
}

/** `editorUndo`: what Undo and Redo can do in the editor's history. */
export function installContextMenu(editorUndo: () => UndoState): void {
  window.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const request = describeTarget(event.target, window.getSelection(), editorUndo, fieldUndoState);
    if (request.editable || request.selection) void call("context_menu", { request });
  });
}

export function describeTarget(
  target: EventTarget | null,
  selection: Selection | null,
  editorUndo: () => UndoState,
  fieldUndo: () => UndoState,
): ContextMenuRequest {
  const element = target instanceof Element ? target : null;
  if (isTextField(element)) {
    const { selectionStart, selectionEnd } = element;
    const editable = !element.readOnly && !element.disabled;
    return {
      editable,
      selection: selectionStart !== null && selectionStart !== selectionEnd,
      ...(editable ? fieldUndo() : NOTHING),
    };
  }
  const editable = element instanceof HTMLElement && element.isContentEditable;
  return {
    editable,
    // Whitespace counts: a selected blank line can still be copied.
    selection: Boolean(selection && !selection.isCollapsed && selection.toString().length > 0),
    ...(editable ? editorUndo() : NOTHING),
  };
}

const NOTHING: UndoState = { canUndo: false, canRedo: false };
