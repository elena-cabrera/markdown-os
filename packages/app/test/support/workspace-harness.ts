import type { Workspace as WorkspaceInfo } from "../../src/platform/types.ts";
import { StatusStore } from "../../src/state/status.ts";
import {
  type ConflictChoice,
  Workspace,
  type WorkspacePrompts,
} from "../../src/state/workspace.ts";
import { FakeEditor } from "./fake-editor.ts";
import { MemoryPlatform } from "./memory-platform.ts";

/** Records every question and answers with what the test queued (defaults otherwise). */
export class ScriptedPrompts implements WorkspacePrompts {
  readonly asked: string[] = [];
  conflictAnswer: ConflictChoice = "cancel";
  reloadAnswer = false;
  closeAnswer: ConflictChoice = "cancel";
  recreateAnswer = false;
  leaveAnswer = false;
  replaceAnswer = false;
  readonly errors: string[] = [];

  async conflict() {
    this.asked.push("conflict");
    return this.conflictAnswer;
  }
  async reloadExternal() {
    this.asked.push("reload");
    return this.reloadAnswer;
  }
  async closeDirty() {
    this.asked.push("close");
    return this.closeAnswer;
  }
  async recreateDeleted() {
    this.asked.push("recreate");
    return this.recreateAnswer;
  }
  async leaveUnsaved() {
    this.asked.push("leave");
    return this.leaveAnswer;
  }
  async replaceExisting() {
    this.asked.push("replace");
    return this.replaceAnswer;
  }
  async replaceOpen() {
    this.asked.push("replace open");
    return this.replaceAnswer;
  }
  async error(title: string, message: string) {
    this.errors.push(`${title}: ${message}`);
  }
}

export class MemoryLocation {
  param: string | null = null;
  title = "";
  fileParam() {
    return this.param;
  }
  setFileParam(path: string | null) {
    this.param = path;
  }
  setTitle(title: string) {
    this.title = title;
  }
}

export async function startWorkspace(
  files: Record<string, string>,
  options: { info?: WorkspaceInfo; param?: string } = {},
) {
  const platform = new MemoryPlatform(files, options.info);
  const editor = new FakeEditor();
  const prompts = new ScriptedPrompts();
  const status = new StatusStore();
  const location = new MemoryLocation();
  location.param = options.param ?? null;
  const workspace = new Workspace({ platform, editor, prompts, status, location });
  await workspace.start();
  /** Types into the active document. */
  const type = (text: string) => {
    const session = workspace.active.value?.session;
    if (!session) throw new Error("no active document");
    editor.edit(session, text);
  };
  return { platform, editor, prompts, status, location, workspace, type };
}
