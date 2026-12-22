/**
 * Right-clicks open the native menu (apps/desktop/src-tauri/src/context_menu.rs). The page says
 * what was clicked; the shell decides which items to show.
 */
import { call } from "./ipc.ts";

export interface ContextMenuRequest {
  editable: boolean;
  selection: boolean;
}

export function installContextMenu(): void {
  window.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const request = describeTarget(event.target, window.getSelection());
    if (request.editable || request.selection) void call("context_menu", { request });
  });
}

export function describeTarget(
  target: EventTarget | null,
  selection: Selection | null,
): ContextMenuRequest {
  const element = target instanceof Element ? target : null;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    const { selectionStart, selectionEnd } = element;
    return {
      editable: !element.readOnly && !element.disabled,
      selection: selectionStart !== null && selectionStart !== selectionEnd,
    };
  }
  return {
    editable: element instanceof HTMLElement && element.isContentEditable,
    // Whitespace counts: a selected blank line can still be copied.
    selection: Boolean(selection && !selection.isCollapsed && selection.toString().length > 0),
  };
}
