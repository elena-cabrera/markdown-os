import { useComputed, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { buildTree, type FolderNode, filterTree } from "../lib/tree.ts";
import { deleteFile, newFile, renamePath } from "./actions.ts";
import { useApp } from "./app-context.ts";
import { PencilIcon, PlusIcon, RefreshIcon, SearchIcon, TrashIcon } from "./icons.tsx";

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

  const renderFolder = (folder: FolderNode) => (
    <ul role={folder.path ? "group" : "tree"} aria-label={folder.path ? undefined : "Files"}>
      {folder.children.map((node) => {
        if (node.type === "file") {
          return (
            <li key={node.path} role="none">
              <button
                type="button"
                role="treeitem"
                class="tree-file"
                aria-current={node.path === activePath ? "page" : undefined}
                data-tooltip={node.path}
                onClick={() => {
                  layout.drawerOpen.value = false;
                  void workspace.open(node.path);
                }}
                onContextMenu={(event) => openMenu(event, node.path, true)}
                onKeyDown={(event) => onRowKey(event, node.path, true)}
              >
                {node.name}
              </button>
            </li>
          );
        }
        const expanded = searching || !closed.value.has(node.path);
        return (
          <li key={node.path} role="none">
            <button
              type="button"
              role="treeitem"
              class="tree-folder"
              aria-expanded={expanded}
              onClick={() => {
                if (searching) return;
                const next = new Set(closed.value);
                if (!next.delete(node.path)) next.add(node.path);
                closed.value = next;
              }}
              onContextMenu={(event) => openMenu(event, node.path, false)}
              onKeyDown={(event) => onRowKey(event, node.path, false)}
            >
              <span class="tree-folder-icon" aria-hidden="true">
                {expanded ? "▼" : "▶"}
              </span>
              <span>{node.name}</span>
            </button>
            {expanded && node.children.length > 0 && renderFolder(node)}
          </li>
        );
      })}
    </ul>
  );

  let body = null;
  if (workspace.files.value.length === 0) {
    body = <p class="sidebar-note">No markdown files yet. Create one to get started.</p>;
  } else if (!shown.value || shown.value.children.length === 0) {
    body = <p class="sidebar-note">No matching files</p>;
  } else {
    body = renderFolder(shown.value);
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
      <nav class="file-tree" aria-label="Files">
        {body}
      </nav>
      {menu.value && (
        <ContextMenu
          target={menu.value}
          onClose={() => {
            menu.value = null;
          }}
        />
      )}
    </>
  );
}

const MENU_MARGIN = 8;

function ContextMenu({ target, onClose }: { target: MenuTarget; onClose: () => void }) {
  const app = useApp();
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

  const run = (action: () => Promise<void>) => {
    onClose();
    void action();
  };

  return (
    <div ref={ref} class="context-menu" role="menu" style={{ left: target.x, top: target.y }}>
      <button
        type="button"
        role="menuitem"
        onClick={() => run(() => renamePath(app, target.path, target.isFile))}
      >
        <PencilIcon />
        Rename
      </button>
      {target.isFile && (
        <>
          <hr />
          <button
            type="button"
            role="menuitem"
            onClick={() => run(() => deleteFile(app, target.path))}
          >
            <TrashIcon />
            Delete
          </button>
        </>
      )}
    </div>
  );
}
