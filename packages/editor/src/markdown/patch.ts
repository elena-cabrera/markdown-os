import { Mark, type Node } from "prosemirror-model";
import { parseMarkdown } from "./parse.ts";
import type { SourceMap } from "./source.ts";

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

/**
 * Pairs each block of `kept` with its twin in `fresh`. Fails when `kept` has a block without
 * an id (or one already paired), since its record could not be found again.
 */
function pairBlocks(kept: Node, fresh: Node, pairs: Map<number, number>): boolean {
  const freshSid = fresh.attrs.sid as number | null | undefined;
  const keptSid = kept.attrs.sid as number | null | undefined;
  if (freshSid != null) {
    if (keptSid == null || pairs.has(keptSid)) return false;
    pairs.set(keptSid, freshSid);
  }
  if (kept.isTextblock || kept.isAtom) return true;
  for (let i = 0; i < kept.childCount; i++) {
    if (!pairBlocks(kept.child(i), fresh.child(i), pairs)) return false;
  }
  return true;
}

function keep(kept: Node, fresh: Node, pairs: Map<number, number>): boolean {
  if (!equalIgnoringSids(kept, fresh)) return false;
  const local = new Map(pairs);
  if (!pairBlocks(kept, fresh, local)) return false;
  for (const [keptSid, freshSid] of local) pairs.set(keptSid, freshSid);
  return true;
}

function bindKept(
  doc: Node,
  ranges: [number, number][],
  source: SourceMap,
  pairs: Map<number, number>,
): void {
  const kept = new Map<number, Node>();
  const collect = (node: Node): void => {
    const sid = node.attrs.sid as number | null | undefined;
    if (sid != null) kept.set(sid, node);
    if (!node.isTextblock && !node.isAtom) node.forEach(collect);
  };
  for (const [from, to] of ranges) for (let i = from; i < to; i++) collect(doc.child(i));
  for (const [keptSid, freshSid] of pairs) {
    const record = source.records.get(freshSid);
    if (!record) continue;
    record.node = kept.get(keptSid) as Node;
    source.records.set(keptSid, record);
  }
}

/** The change from `doc` to the document of `text`, touching only the top-level blocks that differ. */
export function patchFromText(doc: Node, text: string): TextPatch {
  const parsed = parseMarkdown(text);
  const next = parsed.doc;
  const pairs = new Map<number, number>();
  let start = 0;
  while (
    start < doc.childCount &&
    start < next.childCount &&
    keep(doc.child(start), next.child(start), pairs)
  ) {
    start++;
  }
  let end = 0;
  while (
    end < doc.childCount - start &&
    end < next.childCount - start &&
    keep(doc.child(doc.childCount - 1 - end), next.child(next.childCount - 1 - end), pairs)
  ) {
    end++;
  }
  bindKept(
    doc,
    [
      [0, start],
      [doc.childCount - end, doc.childCount],
    ],
    parsed.source,
    pairs,
  );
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
