import { basename, isMarkdownPath } from "./paths.ts";

export interface FolderNode {
  type: "folder";
  name: string;
  path: string;
  children: TreeNode[];
}

export interface FileNode {
  type: "file";
  name: string;
  path: string;
}

export type TreeNode = FolderNode | FileNode;

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: false });

function compareNodes(a: TreeNode, b: TreeNode): number {
  if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
  return collator.compare(a.name, b.name);
}

/** Folder tree of the markdown files in `paths`: folders first, then case-insensitive name order. */
export function buildTree(paths: readonly string[]): FolderNode {
  const root: FolderNode = { type: "folder", name: "", path: "", children: [] };
  const folders = new Map<string, FolderNode>([["", root]]);

  for (const path of paths) {
    if (!isMarkdownPath(path)) continue;
    const parts = path.split("/");
    let parent = root;
    for (let depth = 1; depth < parts.length; depth++) {
      const folderPath = parts.slice(0, depth).join("/");
      let folder = folders.get(folderPath);
      if (!folder) {
        folder = { type: "folder", name: parts[depth - 1] ?? "", path: folderPath, children: [] };
        folders.set(folderPath, folder);
        parent.children.push(folder);
      }
      parent = folder;
    }
    parent.children.push({ type: "file", name: basename(path), path });
  }

  for (const folder of folders.values()) folder.children.sort(compareNodes);
  return root;
}

/** Markdown paths in the order the tree shows them. */
export function treeOrder(paths: readonly string[]): string[] {
  const ordered: string[] = [];
  const visit = (folder: FolderNode) => {
    for (const child of folder.children) {
      if (child.type === "file") ordered.push(child.path);
      else visit(child);
    }
  };
  visit(buildTree(paths));
  return ordered;
}

/**
 * Keeps files whose name contains `query` (case-insensitive) and the folders leading to them.
 * A folder whose own name matches is kept with its matching descendants. Returns null when nothing matches.
 */
export function filterTree(folder: FolderNode, query: string): FolderNode | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return folder;
  const children: TreeNode[] = [];
  for (const child of folder.children) {
    if (child.type === "file") {
      if (child.name.toLowerCase().includes(needle)) children.push(child);
    } else {
      const kept = filterTree(child, needle);
      if (kept) children.push(kept);
      else if (child.name.toLowerCase().includes(needle)) children.push({ ...child, children: [] });
    }
  }
  if (children.length === 0 && folder.path !== "") return null;
  return { ...folder, children };
}

/** One line of the tree as shown: a file, or a folder and whether it is open. */
export interface TreeRow {
  node: TreeNode;
  /** 1 for the top level, as `aria-level`. */
  level: number;
  /** 1-based position among its siblings and their count, as `aria-posinset` and `aria-setsize`. */
  position: number;
  siblings: number;
  expanded: boolean;
}

/** The rows of `folder` in display order, leaving out the contents of folders that are not open. */
export function flattenTree(
  folder: FolderNode,
  isOpen: (folder: FolderNode) => boolean,
): TreeRow[] {
  const rows: TreeRow[] = [];
  const visit = (parent: FolderNode, level: number) => {
    parent.children.forEach((node, index) => {
      const expanded = node.type === "folder" && isOpen(node);
      rows.push({ node, level, position: index + 1, siblings: parent.children.length, expanded });
      if (expanded) visit(node, level + 1);
    });
  };
  visit(folder, 1);
  return rows;
}
