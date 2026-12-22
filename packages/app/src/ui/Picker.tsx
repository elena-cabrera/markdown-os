import { useApp } from "./app-context.ts";

/** Desktop with nothing open: the one way forward is to open a file or folder. */
export function Picker() {
  const { workspace, platform } = useApp();
  if (!workspace.ready.value || workspace.info.value.kind !== "empty" || !platform.pickPath)
    return null;
  return (
    <>
      <div class="modal-overlay" />
      <div
        class="modal picker-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="picker-title"
      >
        <div class="modal-content">
          <h3 id="picker-title" class="modal-title">
            Open a file or folder
          </h3>
          <p class="modal-message">Open a markdown file or a workspace folder to get started.</p>
          <div class="modal-actions">
            <button
              type="button"
              class="btn btn-primary"
              onClick={() => void workspace.pickAndOpen()}
            >
              Open...
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
