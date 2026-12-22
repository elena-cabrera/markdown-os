import type { Dialogs } from "../dialogs/dialog-store.ts";
import { basename } from "../lib/paths.ts";
import type { WorkspacePrompts } from "../state/workspace.ts";

/** The workspace's questions, as dialogs with v1's copy. */
export function dialogPrompts(dialogs: Dialogs): WorkspacePrompts {
  return {
    conflict: () =>
      dialogs.choose({
        title: "File Modified Externally",
        message:
          "This file was changed externally and you have unsaved changes in the editor. What would you like to do?",
        choices: [
          { id: "save", label: "Save My Changes", variant: "primary" },
          { id: "discard", label: "Discard My Changes", variant: "danger" },
        ],
      }),
    reloadExternal: () =>
      dialogs.confirm({
        title: "External Change Detected",
        message:
          "This file was changed externally and you have unsaved changes. Reload and discard your changes?",
        confirmLabel: "Reload",
        cancelLabel: "Keep mine",
        danger: true,
      }),
    closeDirty: (doc) =>
      dialogs.choose({
        title: "Unsaved Changes",
        message: `"${basename(doc.path.value)}" has unsaved changes. What would you like to do?`,
        choices: [
          { id: "save", label: "Save & Close", variant: "primary" },
          { id: "discard", label: "Discard & Close", variant: "danger" },
        ],
      }),
    recreateDeleted: (doc) =>
      dialogs.confirm({
        title: "File Deleted",
        message: `"${basename(doc.path.value)}" was deleted outside Markdown-OS. Save it again with your changes?`,
        confirmLabel: "Save Again",
      }),
    leaveUnsaved: () =>
      dialogs.confirm({
        title: "Unsaved Changes",
        message: "Some changes could not be saved. Leave anyway and lose them?",
        confirmLabel: "Leave",
        danger: true,
      }),
    replaceExisting: (path) =>
      dialogs.confirm({
        title: "File Already Exists",
        message: `"${path}" already exists. Replace it with the imported file?`,
        confirmLabel: "Replace",
        cancelLabel: "Skip",
        danger: true,
      }),
    replaceOpen: (path, imported) =>
      dialogs.confirm({
        title: "Replace File",
        message: `Replace the text of "${basename(path)}" with "${basename(imported)}"?`,
        confirmLabel: "Replace",
        danger: true,
      }),
    error: (title, message) => {
      void dialogs.alert(title, message);
    },
  };
}
