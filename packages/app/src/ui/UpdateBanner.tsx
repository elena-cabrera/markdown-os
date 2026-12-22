import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { PREF_KEYS, readPref, writePref } from "../lib/prefs.ts";
import { useApp } from "./app-context.ts";

/** Desktop: a newer release exists. Dismissing hides it until the next version. */
export function UpdateBanner() {
  const { platform } = useApp();
  const update = useSignal<{ version: string; url: string } | null>(null);

  useEffect(() => {
    const check = platform.checkForUpdate;
    if (!check) return;
    check()
      .then((found) => {
        if (found && readPref(PREF_KEYS.dismissedUpdate) !== found.version) update.value = found;
      })
      .catch(() => undefined);
  }, [platform]);

  const found = update.value;
  if (!found) return null;
  return (
    <div class="update-banner" role="status">
      <span>Markdown-OS {found.version} is available.</span>
      <div>
        <button
          type="button"
          class="btn btn-primary"
          onClick={() => platform.openExternal(found.url)}
        >
          Download
        </button>
        <button
          type="button"
          class="btn btn-neutral"
          onClick={() => {
            writePref(PREF_KEYS.dismissedUpdate, found.version);
            update.value = null;
          }}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
