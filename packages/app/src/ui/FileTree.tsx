import { useComputed, useSignal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { buildTree, filterTree, flattenTree, type TreeRow } from "../lib/tree.ts";
import { deleteFile, newFile, renamePath } from "./actions.ts";
import { useApp } from "./app-context.ts";
import { PencilIcon, PlusIcon, RefreshIcon, SearchIcon, TrashIcon } from "./icons.tsx";
import { useRowWindow } from "./row-window.ts";

interface MenuTarget {
  path: string;
  isFile: boolean;
  x: number;
  y: number;
}

export function FileTree() {
  const app = useApp();
  const { workspace, layout } = app;
  const query = useSignal("");
  const closed = useSignal<ReadonlySet<string>>(new Set());
  const refreshing = useSignal(false);
  const menu = useSignal<MenuTarget | null>(null);
  const tree = useComputed(() => buildTree(workspace.files.value));
  const shown = useComputed(() => filterTree(tree.value, query.value));
  const activePath = workspace.active.value?.path.value;
  const searching = query.value.trim() !== "";
  const rows = useComputed(() =>
    shown.value
      ? flattenTree(
          shown.value,
          (folder) => query.value.trim() !== "" || !closed.value.has(folder.path),
        )
      : [],
  );
  /** The focused row, by path: rows added or removed above it do not change which one it is. */
  const focused = useSignal<string | null>(null);
  /** A row to focus once it is rendered, as after renaming or deleting from its menu. */
  const refocus = useSignal<string | null>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const count = rows.value.length;
  const indexOf = (path: string | null | undefined) =>
    path == null ? -1 : rows.value.findIndex((row) => row.node.path === path);
  const focusedIndex = indexOf(focused.value);
  const rowWindow = useRowWindow(scroller, count, [
    0,
    count - 1,
    indexOf(activePath),
    indexOf(refocus.value),
    focusedIndex - 1,
    focusedIndex,
    focusedIndex + 1,
  ]);

  // The open file's row (always rendered) is scrolled into view when it changes.
  useLayoutEffect(() => {
    scroller?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [activePath, scroller]);

  useLayoutEffect(() => {
    const path = refocus.value;
    if (path === null || !scroller) return;
    refocus.value = null;
    const rendered = scroller.querySelectorAll<HTMLElement>("[data-path]");
    const row = [...rendered].find((element) => element.dataset.path === path);
    row?.querySelector("button")?.focus();
  });

  const rename = async (target: MenuTarget) => {
    refocus.value = await renamePath(app, target.path, target.isFile);
  };
  /** Focus goes to the row that takes the deleted one's place, else the one before it. */
  const remove = async (target: MenuTarget) => {
    const index = indexOf(target.path);
    await deleteFile(app, target.path);
    const after = rows.value;
    const kept = after.some((row) => row.node.path === target.path);
    refocus.value = kept ? target.path : ((after[index] ?? after[index - 1])?.node.path ?? null);
  };

  const refresh = async () => {
    refreshing.value = true;
    try {
      await workspace.refreshFiles();
    } finally {
      refreshing.value = false;
    }
  };

  const openMenu = (event: MouseEvent | KeyboardEvent, path: string, isFile: boolean) => {
    event.preventDefault();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = event instanceof MouseEvent && event.clientX ? event.clientX : rect.left + 12;
    const y = event instanceof MouseEvent && event.clientY ? event.clientY : rect.bottom;
    menu.value = { path, isFile, x, y };
  };
  const onRowKey = (event: KeyboardEvent, path: string, isFile: boolean) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
      openMenu(event, path, isFile);
  };

  const toggle = (path: string) => {
    if (searching) return;
    const next = new Set(closed.value);
    if (!next.delete(path)) next.add(path);
    closed.value = next;
  };

  /** `gap`: rows not rendered just before this one. */
  const renderRow = (row: TreeRow, index: number, gap: number) => {
    const { node } = row;
    const common = {
      type: "button" as const,
      role: "treeitem" as const,
      "aria-level": row.level,
      "aria-posinset": row.position,
      "aria-setsize": row.siblings,
      onContextMenu: (event: MouseEvent) => openMenu(event, node.path, node.type === "file"),
      onKeyDown: (event: KeyboardEvent) => onRowKey(event, node.path, node.type === "file"),
    };
    return (
      <li
        key={node.path}
        role="none"
        data-row={index}
        data-path={node.path}
        style={{
          "--tree-level": row.level - 1,
          marginTop: gap ? `${gap * rowWindow.pitch + 2}px` : undefined,
        }}
      >
        {node.type === "file" ? (
          <button
            {...common}
            class="tree-file"
            aria-current={node.path === activePath ? "page" : undefined}
            data-tooltip={node.path}
            onClick={() => {
              layout.drawerOpen.value = false;
              void workspace.open(node.path);
            }}
          >
            {node.name}
          </button>
        ) : (
          <button
            {...common}
            class="tree-folder"
            aria-expanded={row.expanded}
            data-tooltip={node.path}
            onClick={() => toggle(node.path)}
          >
            <span class="tree-folder-icon" aria-hidden="true">
              {row.expanded ? "▼" : "▶"}
            </span>
            <span class="tree-folder-name">{node.name}</span>
          </button>
        )}
      </li>
    );
  };

  let body = null;
  if (workspace.files.value.length === 0) {
    body = <p class="sidebar-note">No markdown files yet. Create one to get started.</p>;
  } else if (!shown.value || shown.value.children.length === 0) {
    body = <p class="sidebar-note">No matching files</p>;
  } else {
    body = (
      <ul
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: an ARIA tree of list items, as before
        role="tree"
        aria-label="Files"
        onFocusIn={(event) => {
          const row = (event.target as HTMLElement).closest<HTMLElement>("[data-path]");
          focused.value = row?.dataset.path ?? null;
        }}
        onFocusOut={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            focused.value = null;
        }}
      >
        {rowWindow.indices.map((index, i) => {
          const row = rows.value[index];
          return row && renderRow(row, index, index - (rowWindow.indices[i - 1] ?? -1) - 1);
        })}
      </ul>
    );
  }

  return (
    <>
      <div class="tree-tools">
        <div class="tree-search">
          <SearchIcon />
          <input
            type="text"
            placeholder="Search files..."
            aria-label="Search files"
            value={query.value}
            onInput={(event) => {
              query.value = event.currentTarget.value;
            }}
          />
        </div>
        <button
          type="button"
          class="icon-btn"
          data-tooltip="Update files"
          aria-label="Update files"
          aria-busy={refreshing.value}
          disabled={refreshing.value}
          onClick={() => void refresh()}
        >
          <RefreshIcon />
        </button>
        <button
          type="button"
          class="icon-btn"
          data-tooltip="New file"
          aria-label="New file"
          onClick={() => void newFile(app)}
        >
          <PlusIcon />
        </button>
      </div>
      <nav class="file-tree" aria-label="Files" ref={setScroller}>
        {body}
      </nav>
      {menu.value && (
        <ContextMenu
          target={menu.value}
          onClose={() => {
            menu.value = null;
          }}
          onRename={rename}
          onDelete={remove}
        />
      )}
    </>
  );
}

const MENU_MARGIN = 8;

interface ContextMenuProps {
  target: MenuTarget;
  onClose: () => void;
  onRename: (target: MenuTarget) => Promise<void>;
  onDelete: (target: MenuTarget) => Promise<void>;
}

function ContextMenu({ target, onClose, onRename, onDelete }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const box = element.getBoundingClientRect();
    element.style.left = `${Math.max(MENU_MARGIN, Math.min(target.x, innerWidth - box.width - MENU_MARGIN))}px`;
    element.style.top = `${Math.max(MENU_MARGIN, Math.min(target.y, innerHeight - box.height - MENU_MARGIN))}px`;
    element.querySelector("button")?.focus();

    const dismiss = () => close.current();
    const outside = (event: Event) => {
      if (!element.contains(event.target as Node)) dismiss();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", dismiss, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", dismiss, true);
      document.removeEventListener("keydown", key);
    };
  }, [target]);

  const run = (action: (target: MenuTarget) => Promise<void>) => {
    onClose();
    void action(target);
  };

  return (
    <div ref={ref} class="context-menu" role="menu" style={{ left: target.x, top: target.y }}>
      <button type="button" role="menuitem" onClick={() => run(onRename)}>
        <PencilIcon />
        Rename
      </button>
      {target.isFile && (
        <>
          <hr />
          <button type="button" role="menuitem" onClick={() => run(onDelete)}>
            <TrashIcon />
            Delete
          </button>
        </>
      )}
    </div>
  );
}
