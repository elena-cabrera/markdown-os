import { describe, expect, it } from "vitest";
import { type Platform, PlatformError, type Reopen } from "../../src/platform/types.ts";
import { type UpdateSteps, updateAndRestart } from "../../src/state/update.ts";
import { startWorkspace } from "../support/workspace-harness.ts";

/** A workspace with a.md and b.md open, b.md active, and the update's steps around it. */
async function setUp() {
  const harness = await startWorkspace({ "a.md": "A", "b.md": "B" });
  await harness.workspace.open("a.md");
  await harness.workspace.open("b.md");
  const log: string[] = [];
  const installed: Reopen[] = [];
  let installError: Error | null = null;
  let downloadError: Error | null = null;
  let onCover: (() => void) | null = null;
  const steps: UpdateSteps = {
    platform: {
      downloadUpdate: async (progress) => {
        log.push("download");
        progress(40);
        progress(100);
        if (downloadError) throw downloadError;
      },
      installUpdate: async (reopen) => {
        log.push(`install with b.md "${harness.platform.text("b.md")}"`);
        installed.push(reopen);
        if (installError) throw installError;
      },
    },
    workspace: harness.workspace,
    cover: () => {
      log.push("cover");
      onCover?.();
      onCover = null;
      return () => log.push("uncover");
    },
    progress: (percent) => log.push(`${percent}%`),
  };
  return {
    ...harness,
    steps,
    log,
    installed,
    failInstall: (error: Error) => {
      installError = error;
    },
    failDownload: (error: Error) => {
      downloadError = error;
    },
    /** Runs `action` the moment the page is covered, as an edit that slipped in just before. */
    whenCovered: (action: () => void) => {
      onCover = action;
    },
  };
}

describe("update and restart", () => {
  it("downloads, saves, covers the page, then installs with the tabs to reopen", async () => {
    const { steps, log, installed, type } = await setUp();
    type("B typed");
    expect(await updateAndRestart(steps)).toBe("restarting");
    expect(log).toEqual(["download", "40%", "100%", "cover", 'install with b.md "B typed"']);
    expect(installed).toEqual([{ open: null, tabs: ["a.md", "b.md"], active: "b.md" }]);
  });

  it("installs nothing when the user stays to keep changes that could not be saved", async () => {
    const { steps, log, installed, type, platform, prompts } = await setUp();
    type("B kept");
    platform.failWrites = new PlatformError("io", "read-only");
    prompts.leaveAnswer = false;
    expect(await updateAndRestart(steps)).toBe("stayed");
    expect(prompts.asked).toEqual(["leave"]);
    expect(log).not.toContain("cover");
    expect(installed).toEqual([]);
  });

  it("installs once the user agrees to leave what could not be saved", async () => {
    const { steps, installed, type, platform, prompts } = await setUp();
    type("B lost");
    platform.failWrites = new PlatformError("io", "read-only");
    prompts.leaveAnswer = true;
    expect(await updateAndRestart(steps)).toBe("restarting");
    expect(prompts.asked).toEqual(["leave"]);
    expect(installed).toHaveLength(1);
  });

  it("saves again what was typed between the save and the cover", async () => {
    const { steps, log, type, whenCovered } = await setUp();
    whenCovered(() => type("B late"));
    expect(await updateAndRestart(steps)).toBe("restarting");
    expect(log).toEqual([
      "download",
      "40%",
      "100%",
      "cover",
      "uncover",
      "cover",
      'install with b.md "B late"',
    ]);
  });

  it("waits for a save in flight before installing", async () => {
    const { steps, log, type, platform, workspace } = await setUp();
    type("B flying");
    platform.holdWrites = true;
    const saving = workspace.flushAll();
    const updating = updateAndRestart(steps);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(log).not.toContain("cover");
    platform.holdWrites = false;
    platform.release();
    await saving;
    expect(await updating).toBe("restarting");
    expect(log.at(-1)).toBe('install with b.md "B flying"');
  });

  it("waits for images being stored, and saves them in the document before installing", async () => {
    const { steps, log, type, platform, workspace } = await setUp();
    const stored: (() => void)[] = [];
    const desktop: Platform = platform;
    desktop.saveImage = (_doc, name) =>
      new Promise((resolve) => stored.push(() => resolve(`images/${name}`)));
    // As the editor does: each image goes in once stored, then the next one is stored.
    const paste = async (names: string[]) => {
      let text = "B";
      for (const name of names) {
        const src = await workspace.saveImage(new File([], name, { type: "image/png" }));
        text += ` ![](${src})`;
        type(text);
      }
    };
    void paste(["1.png", "2.png"]);
    const updating = updateAndRestart(steps);
    for (let i = 0; i < 2; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(log).not.toContain("cover");
      stored.shift()?.();
    }
    expect(await updating).toBe("restarting");
    expect(log.at(-1)).toBe('install with b.md "B ![](images/1.png) ![](images/2.png)"');
  });

  it("does not call an edit made while saving a failure", async () => {
    const { steps, log, type, platform, prompts } = await setUp();
    type("B one");
    platform.holdWrites = true;
    const updating = updateAndRestart(steps);
    await new Promise((resolve) => setTimeout(resolve, 10));
    type("B two");
    platform.holdWrites = false;
    platform.release();
    expect(await updating).toBe("restarting");
    expect(prompts.asked).toEqual([]);
    expect(log.at(-1)).toBe('install with b.md "B two"');
  });

  it("uncovers the page and keeps it usable when the install fails", async () => {
    const { steps, log, failInstall, workspace, type, platform } = await setUp();
    failInstall(new PlatformError("io", "permission denied"));
    expect(await updateAndRestart(steps)).toBe("install-failed");
    expect(log.slice(-2)).toEqual(['install with b.md "B"', "uncover"]);
    type("B after");
    await workspace.flushAll();
    expect(platform.text("b.md")).toBe("B after");
  });

  it("neither saves nor covers when the download fails", async () => {
    const { steps, log, failDownload, installed } = await setUp();
    failDownload(new PlatformError("io", "signature mismatch"));
    expect(await updateAndRestart(steps)).toBe("download-failed");
    expect(log).toEqual(["download", "40%", "100%"]);
    expect(installed).toEqual([]);
  });

  it("reopens a file opened from the system while saving, and opens it if the install fails", async () => {
    const { steps, installed, failInstall, workspace, platform, whenCovered } = await setUp();
    const opened: string[] = [];
    const desktop: Platform = platform;
    desktop.openPath = async (path) => {
      opened.push(path);
      return platform.boot();
    };
    whenCovered(() => void workspace.handleEvent({ type: "open-path", path: "/other/c.md" }));
    failInstall(new PlatformError("io", "no space"));
    expect(await updateAndRestart(steps)).toBe("install-failed");
    expect(installed[0]?.open).toBe("/other/c.md");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(opened).toEqual(["/other/c.md"]);
  });

  it("ignores menu commands while the update holds the workspace", async () => {
    const { steps, workspace, platform, whenCovered } = await setUp();
    let picked = false;
    const desktop: Platform = platform;
    desktop.pickPath = async () => {
      picked = true;
      return null;
    };
    desktop.openPath = async () => platform.boot();
    whenCovered(() => void workspace.handleEvent({ type: "menu", command: "open" }));
    expect(await updateAndRestart(steps)).toBe("restarting");
    expect(picked).toBe(false);
  });

  it("starts after a workspace switch under way, and reopens the new workspace", async () => {
    const { steps, installed, workspace, platform } = await setUp();
    const switching = workspace.switchTo(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      const boot = await platform.boot();
      return { ...boot, workspace: { kind: "folder", location: "/w2", file: null }, files: [] };
    });
    const updating = updateAndRestart(steps);
    await switching;
    expect(await updating).toBe("restarting");
    // The other folder, with no tab open yet.
    expect(installed).toEqual([{ open: null, tabs: [], active: null }]);
  });
});

describe("restarting into the new version", () => {
  it("opens the tabs that were open, and the one that was active", async () => {
    const { workspace, platform } = await startWorkspace({ "a.md": "A", "b.md": "B", "c.md": "C" });
    const boot = await platform.boot();
    await workspace.load({ ...boot, tabs: ["c.md", "gone.md", "a.md"], active: "c.md" });
    expect(workspace.tabs.value.map((doc) => doc.path.value)).toEqual(["c.md", "a.md"]);
    expect(workspace.active.value?.path.value).toBe("c.md");
  });
});
