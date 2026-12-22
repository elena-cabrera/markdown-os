import { basename } from "./paths.ts";

/**
 * Label for each open tab: the basename, or, when several tabs share it, the shortest
 * trailing part of the path that tells them apart (the full path when none does).
 */
export function tabNames(paths: readonly string[]): Map<string, string> {
  const names = new Map<string, string>();
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    const name = basename(path);
    names.set(path, name);
    const group = groups.get(name);
    if (group) group.push(path);
    else groups.set(name, [path]);
  }

  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const parts = new Map(group.map((path) => [path, path.split("/")]));
    const maxDepth = Math.max(...[...parts.values()].map((p) => p.length));
    const unresolved = new Set(group);
    for (let depth = 2; depth <= maxDepth && unresolved.size > 0; depth++) {
      const bySuffix = new Map<string, string[]>();
      for (const path of group) {
        const suffix = (parts.get(path) ?? []).slice(-depth).join("/");
        bySuffix.set(suffix, [...(bySuffix.get(suffix) ?? []), path]);
      }
      for (const [suffix, owners] of bySuffix) {
        const [owner] = owners;
        if (owners.length === 1 && owner && unresolved.has(owner)) {
          names.set(owner, suffix);
          unresolved.delete(owner);
        }
      }
    }
    for (const path of unresolved) names.set(path, path);
  }
  return names;
}
