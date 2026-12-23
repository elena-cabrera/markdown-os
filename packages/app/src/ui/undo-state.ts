import { effect } from "@preact/signals";
import type { App } from "./app-context.ts";

/** Tells the platform whether the editor can undo and redo, each time that changes. */
export function reportUndoState(
  { platform, editorSignals }: Pick<App, "platform" | "editorSignals">,
  signal: AbortSignal,
): void {
  const report = platform.undoState;
  if (!report) return;
  let sent = "";
  const stop = effect(() => {
    const { canUndo, canRedo } = editorSignals.active.value;
    const key = `${canUndo} ${canRedo}`;
    if (key === sent) return;
    sent = key;
    report({ canUndo, canRedo });
  });
  signal.addEventListener("abort", stop);
}
