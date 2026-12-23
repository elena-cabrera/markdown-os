import { Mark, type Node } from "prosemirror-model";
import { parseMarkdown } from "./parse.ts";
import type { BlockRecord, SourceMap } from "./source.ts";

/** Identical except for block ids. */
export function equalIgnoringSids(a: Node, b: Node): boolean {
  if (a.type !== b.type || !Mark.sameSet(a.marks, b.marks)) return false;
  for (const key of Object.keys(a.attrs)) {
    if (key !== "sid" && JSON.stringify(a.attrs[key]) !== JSON.stringify(b.attrs[key]))
      return false;
  }
  if (a.isText) return a.text === b.text;
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) {
    if (!equalIgnoringSids(a.child(i), b.child(i))) return false;
  }
  return true;
}

/**
 * How to turn a document into the one for a new text by replacing top-level blocks
 * `[from, to)` of the current document with `nodes`. The blocks kept are bound to `source`,
 * so serializing the patched document gives back the new text exactly.
 */
export interface TextPatch {
  from: number;
  to: number;
  nodes: Node[];
  source: SourceMap;
  frontmatter: string | null;
}

/** Blocks kept from a document, by id: the node and the record of its twin in a new parse. */
export type Bindings = Map<number, [node: Node, record: BlockRecord | undefined]>;

function pairInto(
  kept: Node,
  fresh: Node,
  source: SourceMap,
  bindings: Bindings,
  added: number[],
): boolean {
  const freshSid = fresh.attrs.sid as number | null | undefined;
  const keptSid = kept.attrs.sid as number | null | undefined;
  if (freshSid != null) {
    if (keptSid == null || bindings.has(keptSid) || source.records.has(keptSid)) return false;
    bindings.set(keptSid, [kept, source.records.get(freshSid)]);
    added.push(keptSid);
  }
  if (kept.isTextblock || kept.isAtom) return true;
  for (let i = 0; i < kept.childCount; i++) {
    if (!pairInto(kept.child(i), fresh.child(i), source, bindings, added)) return false;
  }
  return true;
}

/**
 * Adds each block of `kept` to `bindings` with the record of its twin in `fresh`, parsed into
 * `source`. Fails, adding nothing, when `kept` has a block without an id (or one already
 * bound), since its record could not be found again.
 */
export function pairBlocks(
  kept: Node,
  fresh: Node,
  source: SourceMap,
  bindings: Bindings,
): boolean {
  const added: number[] = [];
  if (pairInto(kept, fresh, source, bindings, added)) return true;
  for (const sid of added) bindings.delete(sid);
  return false;
}

/** Binds the kept blocks to the records of their twins, so they serialize as the new text. */
export function bindBlocks(source: SourceMap, bindings: Bindings): void {
  for (const [sid, [node, record]] of bindings) {
    if (!record) continue;
    record.node = node;
    source.records.set(sid, record);
  }
}

/** The change from `doc` to the document of `text`, touching only the top-level blocks that differ. */
export function patchFromText(doc: Node, text: string): TextPatch {
  const parsed = parseMarkdown(text);
  const next = parsed.doc;
  const bindings: Bindings = new Map();
  const keep = (kept: Node, fresh: Node) =>
    equalIgnoringSids(kept, fresh) && pairBlocks(kept, fresh, parsed.source, bindings);
  let start = 0;
  while (
    start < doc.childCount &&
    start < next.childCount &&
    keep(doc.child(start), next.child(start))
  ) {
    start++;
  }
  let end = 0;
  while (
    end < doc.childCount - start &&
    end < next.childCount - start &&
    keep(doc.child(doc.childCount - 1 - end), next.child(next.childCount - 1 - end))
  ) {
    end++;
  }
  bindBlocks(parsed.source, bindings);
  const nodes: Node[] = [];
  for (let i = start; i < next.childCount - end; i++) nodes.push(next.child(i));
  return {
    from: start,
    to: doc.childCount - end,
    nodes,
    source: parsed.source,
    frontmatter: next.attrs.frontmatter as string | null,
  };
}
