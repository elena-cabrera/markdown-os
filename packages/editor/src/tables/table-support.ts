import type { Node } from "prosemirror-model";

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
