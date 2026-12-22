import { useComputed } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { tabNames } from "../lib/tab-names.ts";
import type { OpenDoc } from "../state/open-doc.ts";
import { useApp } from "./app-context.ts";

export function TabsBar() {
  const { workspace } = useApp();
  const names = useComputed(() => tabNames(workspace.tabs.value.map((doc) => doc.path.value)));
  const active = workspace.active.value;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const tabs = [
      ...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[role=tab]"),
    ];
    const index = tabs.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    tabs[(index + step + tabs.length) % tabs.length]?.focus();
  };

  return (
    <div class="tabs-bar" role="tablist" aria-label="Open files" onKeyDown={onKeyDown}>
      {workspace.tabs.value.map((doc) => (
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
        tabIndex={active ? 0 : -1}
        data-tooltip={deleted ? `${path} (deleted on disk)` : path}
        onClick={() => void workspace.activate(doc)}
      >
        {name}
      </button>
      {doc.dirty.value && (
        <span class="tab-dirty" role="img" aria-label="Unsaved changes">
          •
        </span>
      )}
      <button
        type="button"
        class="tab-close"
        aria-label={`Close ${name}`}
        data-tooltip="Close tab"
        onClick={close}
      >
        ×
      </button>
    </div>
  );
}
