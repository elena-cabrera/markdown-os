/**
 * Whether Undo and Redo can act, for the Edit menu and the context menu. In a focused text field
 * they act on the field (see `runInTextField` in events.ts), elsewhere on the editor's history.
 */
import type { UndoState } from "../types.ts";
import { call } from "./ipc.ts";

export function isTextField(
  element: Element | null,
): element is HTMLInputElement | HTMLTextAreaElement {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
}

/** What `document.execCommand("undo")` would do in the focused text field. */
export function fieldUndoState(): UndoState {
  return {
    canUndo: document.queryCommandEnabled("undo"),
    canRedo: document.queryCommandEnabled("redo"),
  };
}

export function undoTracker(send: (state: UndoState) => void = sendToShell) {
  let editor: UndoState = { canUndo: false, canRedo: false };
  let sent = "";
  const current = (): UndoState =>
    isTextField(document.activeElement) ? fieldUndoState() : editor;
  const report = () => {
    const state = current();
    const key = `${state.canUndo} ${state.canRedo}`;
    if (key === sent) return;
    sent = key;
    send(state);
  };
  document.addEventListener("focusin", report);
  // During focusout the field may still be the active element.
  document.addEventListener("focusout", () => setTimeout(report));
  // Typing in the editor reaches the shell through `editorChanged`, only when the state changes.
  document.addEventListener("input", (event) => {
    if (isTextField(event.target instanceof Element ? event.target : null)) report();
  });
  return {
    editor: () => editor,
    editorChanged(state: UndoState): void {
      editor = state;
      report();
    },
  };
}

function sendToShell(state: UndoState): void {
  void call("undo_state", { state }).catch(() => {});
}
