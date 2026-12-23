/** Where keyboard focus is inside an open dialog. */
export type DialogFocus = "field" | "multiline-field" | "button" | "cancel-button" | "dialog";

export type DialogKeyAction = "confirm" | "cancel" | "next" | "previous" | null;

export interface DialogKey {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  isComposing?: boolean;
}

/**
 * What a key does in a dialog. Esc cancels. Enter confirms, except on a button (which
 * activates that button) and in a multiline field (newline; Ctrl/Cmd+Enter confirms).
 * Tab and Shift+Tab move focus and stay inside the dialog.
 */
export function dialogKeyAction(event: DialogKey, focus: DialogFocus): DialogKeyAction {
  if (event.isComposing) return null;
  switch (event.key) {
    case "Escape":
      return "cancel";
    case "Tab":
      return event.shiftKey ? "previous" : "next";
    case "Enter":
      if (focus === "button" || focus === "cancel-button") return null;
      if (focus === "multiline-field") return event.metaKey || event.ctrlKey ? "confirm" : null;
      return "confirm";
    default:
      return null;
  }
}
