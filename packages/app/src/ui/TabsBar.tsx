import { useComputed } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { tabNames } from "../lib/tab-names.ts";
import type { OpenDoc } from "../state/open-doc.ts";
import { useApp } from "./app-context.ts";

/**
 * Open files as a tab list. Arrow keys move between tabs and Delete closes the focused one, as
 * in the WAI-ARIA deletable tabs pattern: a tab list may hold only tabs, so the close buttons
 * are for the pointer and hidden from assistive technology.
 */
export function TabsBar() {
  const { workspace } = useApp();
  const names = useComputed(() => tabNames(workspace.tabs.value.map((doc) => doc.path.value)));
  const active = workspace.active.value;
  const docs = workspace.tabs.value;

  const onKeyDown = async (event: KeyboardEvent) => {
    const bar = event.currentTarget as HTMLElement;
    const tabs = [...bar.querySelectorAll<HTMLElement>("[role=tab]")];
    const index = tabs.indexOf(document.activeElement as HTMLElement);
    const doc = docs[index];
    if (!doc) return;
    // The key labelled Delete on a Mac laptop is Backspace.
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      if (await workspace.close(doc))
        bar.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    tabs[(index + step + tabs.length) % tabs.length]?.focus();
  };

  // The bar keeps its place while no file is open, so opening the first one moves nothing.
  if (docs.length === 0) return <div class="tabs-bar" />;
  return (
    <div class="tabs-bar" role="tablist" aria-label="Open files" onKeyDown={onKeyDown}>
      {docs.map((doc) => (
        <Tab
          key={doc.session.id}
          doc={doc}
          name={names.value.get(doc.path.value) ?? ""}
          active={doc === active}
        />
      ))}
    </div>
  );
}

function Tab({ doc, name, active }: { doc: OpenDoc; name: string; active: boolean }) {
  const { workspace } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  const path = doc.path.value;
  const deleted = doc.deleted.value;

  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  const close = () => void workspace.close(doc);
  return (
    <div
      ref={ref}
      class="tab"
      data-active={active || undefined}
      data-deleted={deleted || undefined}
      onAuxClick={(event) => {
        if (event.button === 1) close();
      }}
    >
      <button
        type="button"
        role="tab"
        class="tab-label"
        aria-selected={active}
        aria-keyshortcuts="Delete"
        tabIndex={active ? 0 : -1}
        data-tooltip={deleted ? `${path} (deleted on disk)` : path}
        onClick={() => void workspace.activate(doc)}
      >
        <span class="tab-name">{name}</span>
        {doc.dirty.value && (
          <span class="tab-dirty" role="img" aria-label="Unsaved changes">
            •
          </span>
        )}
      </button>
      <button
        type="button"
        class="tab-close"
        aria-hidden="true"
        tabIndex={-1}
        data-tooltip="Close tab"
        onMouseDown={(event) => event.preventDefault()}
        onClick={close}
      >
        ×
      </button>
    </div>
  );
}
