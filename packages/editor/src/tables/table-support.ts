import type { Node, ResolvedPos } from "prosemirror-model";

type TablePlugins = typeof import("./table-plugins.ts").tablePlugins;

let loading: Promise<TablePlugins> | null = null;

/** The table plugins, loaded once on first use. */
export function loadTablePlugins(): Promise<TablePlugins> {
  loading ??= import("./table-plugins.ts").then((module) => module.tablePlugins);
  return loading;
}

/** True when `doc` holds a table anywhere. Does not look inside textblocks. */
export function hasTable(doc: Node): boolean {
  let found = false;
  doc.descendants((node) => {
    if (found || node.isTextblock || node.isAtom) return false;
    if (node.type.spec.tableRole === "table") found = true;
    return !found;
  });
  return found;
}

/** Depth of the table around `$pos`, or 0 outside tables. */
export function tableDepth($pos: ResolvedPos): number {
  for (let depth = $pos.depth; depth > 0; depth--)
    if ($pos.node(depth).type.spec.tableRole === "table") return depth;
  return 0;
}
