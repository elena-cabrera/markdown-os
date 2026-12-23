import type { MarkType, Node, NodeType } from "prosemirror-model";

type Probe = (node: Node) => unknown;

/** A cell writes some things its own way (a line break as `<br>`), so tables are left out. */
const isTable = (node: Node) => node.type.spec.tableRole === "table";

/** The last value `probe` gives in `node`'s content before `pos` (relative to `start`), nearest first. */
function lastBefore(node: Node, start: number, pos: number, probe: Probe): unknown {
  let end = start + node.content.size;
  for (let i = node.childCount - 1; i >= 0; i--) {
    const child = node.child(i);
    const from = end - child.nodeSize;
    end = from;
    if (from >= pos) continue;
    if (!child.isLeaf && !isTable(child)) {
      const inner = lastBefore(child, from + 1, pos, probe);
      if (inner !== undefined) return inner;
    }
    const own = probe(child);
    if (own !== undefined) return own;
  }
  return undefined;
}

function firstAfter(doc: Node, pos: number, probe: Probe): unknown {
  let found: unknown;
  doc.nodesBetween(pos, doc.content.size, (node, at) => {
    if (found !== undefined || isTable(node)) return false;
    if (at >= pos) found = probe(node);
    return found === undefined;
  });
  return found;
}

/**
 * The attribute `attr` of the nearest node or mark of `type` before `pos` in the document, else
 * after it, else undefined: how the author writes that kind of thing, for a new one.
 */
export function nearestStyle(
  doc: Node,
  pos: number,
  type: NodeType | MarkType,
  attr: string,
): unknown {
  const probe: Probe =
    "isInSet" in type
      ? (node) => type.isInSet(node.marks)?.attrs[attr]
      : (node) => (node.type === type ? node.attrs[attr] : undefined);
  return lastBefore(doc, 0, pos, probe) ?? firstAfter(doc, pos, probe);
}

/** `{ [attr]: style }` when the document has one, else no attributes (the schema default). */
export function styleAttrs(
  doc: Node,
  pos: number,
  type: NodeType | MarkType,
  attr: string,
): Record<string, unknown> {
  const style = nearestStyle(doc, pos, type, attr);
  return style === undefined ? {} : { [attr]: style };
}
