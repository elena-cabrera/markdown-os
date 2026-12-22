import type { Signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { importFromComputer } from "./actions.ts";
import { useApp } from "./app-context.ts";
import { FileTree } from "./FileTree.tsx";
import { FolderOpenIcon, SectionChevron } from "./icons.tsx";
import { Toc } from "./Toc.tsx";

export function Sidebar() {
  const { workspace, layout } = useApp();
  return (
    <aside
      id="sidebar"
      class="sidebar panel"
      aria-label="Sidebar"
      data-booting={!workspace.ready.value || undefined}
    >
      <OpenButton />
      {workspace.hasTabs.value && (
        <Section name="Files" collapsed={layout.filesCollapsed} class="files-section">
          <FileTree />
        </Section>
      )}
      <Section name="Contents" collapsed={layout.tocCollapsed} class="toc-section">
        <Toc />
      </Section>
    </aside>
  );
}

/** "Import" on the web, "Open" where the platform has a picker or can reveal the folder. */
function OpenButton() {
  const app = useApp();
  const { workspace, platform } = app;
  const kind = workspace.info.value.kind;
  let label: string;
  let tooltip: string;
  let action: () => void;
  if (kind === "browser") {
    label = "Import";
    tooltip = "Import markdown files";
    action = () => importFromComputer(app);
  } else if (platform.pickPath) {
    label = "Open";
    tooltip = "Open file or folder";
    action = () => void workspace.pickAndOpen();
  } else if (platform.reveal && kind !== "empty") {
    const reveal = platform.reveal;
    label = "Open";
    tooltip = "Open file or folder";
    action = () => void reveal();
  } else {
    return null;
  }
  return (
    <button
      type="button"
      class="sidebar-open-btn"
      data-tooltip={tooltip}
      aria-label={tooltip}
      onClick={action}
    >
      <FolderOpenIcon />
      <span>{label}</span>
    </button>
  );
}

function Section({
  name,
  collapsed,
  class: className,
  children,
}: {
  name: string;
  collapsed: Signal<boolean>;
  class: string;
  children: ComponentChildren;
}) {
  const id = `section-${name.toLowerCase()}`;
  return (
    <section class={`${className}${collapsed.value ? " collapsed" : ""}`} aria-label={name}>
      <button
        type="button"
        class="section-toggle"
        aria-expanded={!collapsed.value}
        aria-controls={id}
        onClick={() => {
          collapsed.value = !collapsed.value;
        }}
      >
        <SectionChevron />
        <span>{name}</span>
      </button>
      <div id={id} class="section-body" hidden={collapsed.value}>
        {children}
      </div>
    </section>
  );
}
