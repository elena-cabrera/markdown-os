/**
 * Adds `items` to the end of `out`. `out.push(...items)` passes one argument per item, which
 * overflows the stack for long lists (JavaScriptCore allows fewer arguments than V8).
 */
export function append<T>(out: T[], items: readonly T[]): void {
  for (const item of items) out.push(item);
}
