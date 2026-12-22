import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { createFirstNote } from "./actions.ts";
import { useApp } from "./app-context.ts";
import { FindBar, UpdateBanner } from "./lazy-parts.ts";
import { Toc } from "./Toc.tsx";
import { Toolbar } from "./Toolbar.tsx";

/** The document area: editor, toolbar, find bar, and the states shown instead of a document. */
export function ViewArea() {
  const { workspace, layout, platform } = useApp();
  const ready = workspace.ready.value;
  const hasDoc = workspace.active.value !== null;
  return (
    <div class="view-area">
      {platform.checkForUpdate && <UpdateBanner />}
      {layout.focusMode.value && <Toc variant="focus" />}
      <EditorHost />
      {layout.findOpen.value && hasDoc && <FindBar />}
      {hasDoc && <Toolbar />}
      {ready && !hasDoc && <EmptyState />}
      {(workspace.loading.value || layout.exporting.value) && (
        <div class="content-loading">
          <div class="spinner" />
        </div>
      )}
      {!ready && (
        <div class="empty-state">
          <p class="boot-message">Loading markdown document...</p>
        </div>
      )}
    </div>
  );
}

/** Puts the editor's scroll container in place and tracks the heading at the top. */
function EditorHost() {
  const { editorMount, editor, editorSignals } = useApp();
  const host = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    host.current?.append(editorMount);
  }, [editorMount]);

  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        editorSignals.currentHeading.value = editor.headingAtScroll();
      });
    };
    editorMount.addEventListener("scroll", onScroll, { passive: true });
    return () => editorMount.removeEventListener("scroll", onScroll);
  }, [editor, editorMount, editorSignals]);

  return <div ref={host} style={{ display: "contents" }} />;
}

function EmptyState() {
  const app = useApp();
  const { workspace } = app;
  const kind = workspace.info.value.kind;
  let title = "No file selected";
  let subtitle = "Select a file from the sidebar to open it.";
  let action: { label: string; run: () => void } | null = null;
  if (kind === "empty") {
    title = "Open a markdown file or workspace folder";
    subtitle = "Use the picker to open a file or folder.";
  } else if (kind === "folder" && workspace.files.value.length === 0) {
    title = "This folder has no markdown files yet";
    subtitle = "Create the first note to start editing this workspace.";
    action = { label: "Create first note", run: () => void createFirstNote(app) };
  }
  return (
    <div class="empty-state">
      <div class="empty-state-content">
        <h2 class="empty-state-title">{title}</h2>
        <p class="empty-state-subtitle">{subtitle}</p>
        {action && (
          <button type="button" class="btn btn-primary" onClick={action.run}>
            {action.label}
          </button>
        )}
      </div>
    </div>
  );
}
