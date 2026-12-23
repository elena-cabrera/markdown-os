import type { Platform } from "../platform/types.ts";
import type { Workspace } from "./workspace.ts";

export interface UpdateSteps {
  platform: Required<Pick<Platform, "downloadUpdate" | "installUpdate">>;
  workspace: Pick<Workspace, "hold" | "settled" | "leave" | "edits" | "reopen">;
  /** Covers the page so nothing more can be typed or clicked; returns what uncovers it. */
  cover(): () => void;
  progress(percent: number | null): void;
}

export type UpdateOutcome = "restarting" | "stayed" | "download-failed" | "install-failed";

/**
 * "Update and restart": download, save what is open the way quitting does, cover the page, then
 * install. When the user stays to keep changes that could not be saved, nothing is installed and
 * the download is kept for the next try. A failed install leaves the page as it was.
 */
export async function updateAndRestart(steps: UpdateSteps): Promise<UpdateOutcome> {
  const { platform, workspace } = steps;
  try {
    await platform.downloadUpdate(steps.progress);
  } catch {
    return "download-failed";
  }
  return workspace.hold(async () => {
    for (;;) {
      await workspace.settled();
      const edits = workspace.edits;
      if (!(await workspace.leave())) return "stayed";
      const uncover = steps.cover();
      // An image pasted while saving or asking still lands behind the cover: wait for it.
      await workspace.settled();
      // Typed or inserted while saving or asking: save that too before installing.
      if (workspace.edits !== edits) {
        uncover();
        continue;
      }
      try {
        await platform.installUpdate(workspace.reopen());
        return "restarting";
      } catch {
        uncover();
        return "install-failed";
      }
    }
  });
}
