import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { PREF_KEYS, readPref, writePref } from "../lib/prefs.ts";
import { updateAndRestart } from "../state/update.ts";
import { useApp } from "./app-context.ts";

type Step =
  | { name: "offered" }
  | { name: "blocked" }
  | { name: "downloading"; percent: number | null }
  | { name: "failed"; message: string };

/** The app may stay open for days, so it does not look only when it starts. */
const LOOK_AGAIN_MS = 60 * 60 * 1000;

/**
 * Desktop: a newer release exists. "Update and restart" installs it; "Not now" hides the notice
 * until the next version. A copy that cannot replace itself offers the download page instead.
 */
export function UpdateBanner() {
  const app = useApp();
  const { platform, workspace } = app;
  const update = useSignal<{ version: string; url: string } | null>(null);
  const step = useSignal<Step>({ name: "offered" });

  useEffect(() => {
    const check = platform.checkForUpdate;
    if (!check) return;
    const look = async () => {
      const found = await check();
      if (!found || readPref(PREF_KEYS.dismissedUpdate) === found.version) return;
      const installs =
        platform.downloadUpdate && platform.installUpdate && (await platform.canInstallUpdate?.());
      // Leaves alone a notice that is up already, and an update under way.
      if (update.value?.version === found.version || step.value.name === "downloading") return;
      step.value = { name: installs ? "offered" : "blocked" };
      update.value = found;
    };
    const run = () => void look().catch(() => undefined);
    run();
    const timer = setInterval(run, LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [platform]);

  const found = update.value;
  if (!found) return null;
  const current = step.value;

  const start = async () => {
    const { downloadUpdate, installUpdate } = platform;
    // Read now, not from this render: a second click may come before the next one.
    if (step.value.name !== "offered" || !downloadUpdate || !installUpdate) return;
    step.value = { name: "downloading", percent: null };
    const outcome = await updateAndRestart({
      platform: { downloadUpdate, installUpdate },
      workspace,
      cover: coverPage,
      progress: (percent) => {
        step.value = { name: "downloading", percent };
      },
    });
    if (outcome === "stayed") step.value = { name: "offered" };
    else if (outcome !== "restarting") {
      const verb = outcome === "download-failed" ? "downloaded" : "installed";
      step.value = {
        name: "failed",
        message: `Markdown-OS ${found.version} could not be ${verb}.`,
      };
    }
  };
  const dismiss = () => {
    writePref(PREF_KEYS.dismissedUpdate, found.version);
    update.value = null;
  };
  const download = (
    <button type="button" class="btn btn-primary" onClick={() => platform.openExternal(found.url)}>
      Download
    </button>
  );
  const notNow = (
    <button type="button" class="btn btn-neutral" onClick={dismiss}>
      Not now
    </button>
  );

  return (
    <div class="update-banner" role="status">
      {current.name === "offered" && (
        <>
          <span>Markdown-OS {found.version} is available.</span>
          <div>
            <button type="button" class="btn btn-primary" onClick={() => void start()}>
              Update and restart
            </button>
            {notNow}
          </div>
        </>
      )}
      {current.name === "blocked" && (
        <>
          <span>
            Markdown-OS {found.version} is available. Move Markdown-OS to the Applications folder to
            update it.
          </span>
          <div>
            {download}
            {notNow}
          </div>
        </>
      )}
      {current.name === "downloading" && (
        <span>
          Downloading…
          {/* Not read out: the notice would announce every percent. */}
          {current.percent !== null && <span aria-hidden="true"> {current.percent}%</span>}
        </span>
      )}
      {current.name === "failed" && (
        <>
          <span>{current.message}</span>
          <div>
            {download}
            {notNow}
          </div>
        </>
      )}
    </div>
  );
}

const BLOCKED_EVENTS = [
  "keydown",
  "keypress",
  "keyup",
  "beforeinput",
  "paste",
  "cut",
  "drop",
  "dragover",
  "pointerdown",
  "mousedown",
  "click",
  "dblclick",
  "contextmenu",
];

/** While the update installs, nothing in the page takes input. */
function coverPage(): () => void {
  const page = [...document.body.children];
  const cover = document.createElement("div");
  cover.className = "update-cover";
  cover.textContent = "Restarting…";
  const stop = new AbortController();
  const block = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  for (const type of BLOCKED_EVENTS) {
    window.addEventListener(type, block, { capture: true, signal: stop.signal });
  }
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  for (const element of page) if (element instanceof HTMLElement) element.inert = true;
  document.body.append(cover);
  return () => {
    stop.abort();
    cover.remove();
    for (const element of page) if (element instanceof HTMLElement) element.inert = false;
  };
}
