/**
 * Random transactions, covering what the editor can do to a document: typing, deleting across
 * blocks, splits, joins, lifts, wraps, moves and copies (which keep block ids), marks, block
 * attributes, table changes and partial undo.
 */
import { Fragment, type Mark, type Node, Slice } from "prosemirror-model";
import { canJoin, canSplit, findWrapping, liftTarget, type Transform } from "prosemirror-transform";
import { schema } from "../../../../src/schema.ts";
import { int, pick, type Rng } from "./random.ts";

const { nodes, marks } = schema;

const SNIPPETS = [
  "q",
  "word",
  " ",
  "  ",
  "\t",
  "*",
  "**",
  "_",
  "__",
  "`",
  "``",
  "[",
  "]",
  "(",
  ")",
  "![",
  "<",
  ">",
  "<b>",
  "#",
  "# ",
  "1.",
  "1. ",
  "2)",
  "-",
  "- ",
  "+ ",
  "|",
  "\\",
  "$",
  "$$",
  "&",
  "&amp;",
  "~",
  "~~",
  "!",
  "=",
  "===",
  "---",
  "[x] ",
  "[ ] ",
  "[^1]",
  "http://x.y",
  "www.a.com",
  "a@b.co",
  ":",
  '"',
  "'",
  "<!--",
  "é",
  "😀",
  "*a*",
  "x_y_z",
  "a\\",
  "[a]: /u",
  "    code",
];

interface Textblock {
  node: Node;
  /** Start and end of its content. */
  from: number;
  to: number;
  /** A random position inside it. */
  at: number;
}

interface Block {
  node: Node;
  pos: number;
  depth: number;
}

const TABLE_PARTS = new Set(["table_row", "table_cell", "table_header"]);

function textblocks(doc: Node): Omit<Textblock, "at">[] {
  const out: Omit<Textblock, "at">[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) out.push({ node, from: pos + 1, to: pos + 1 + node.content.size });
    return !node.isTextblock;
  });
  return out;
}

function someTextblock(rng: Rng, doc: Node): Textblock | null {
  const all = textblocks(doc);
  if (!all.length) return null;
  const found = pick(rng, all);
  return { ...found, at: found.from + int(rng, found.to - found.from + 1) };
}

/** Blocks that can be moved, copied, deleted or joined on their own (tables stay rectangular). */
function blocks(doc: Node): Block[] {
  const out: Block[] = [];
  doc.descendants((node, pos) => {
    if (node.isBlock && !TABLE_PARTS.has(node.type.name))
      out.push({ pos, node, depth: doc.resolve(pos).depth });
    return !node.isTextblock && !node.isAtom && node.type.name !== "table";
  });
  return out;
}

function randomMark(rng: Rng): Mark {
  switch (int(rng, 6)) {
    case 0:
      return marks.em.create({ markup: pick(rng, ["*", "_"]) });
    case 1:
      return marks.strong.create({ markup: pick(rng, ["**", "__"]) });
    case 2:
      return marks.strike.create();
    case 3:
      return marks.code.create();
    case 4:
      return marks.link.create({
        href: pick(rng, ["/u", "http://e.com/a_b", "a b", "(x)", ""]),
        title: pick(rng, [null, "t", 'a"b']),
      });
    default:
      return marks.html_tag.create({ tag: "sub", open: "<sub>", close: "</sub>" });
  }
}

function newBlock(rng: Rng): Node {
  const text = (value: string) => schema.text(value);
  switch (int(rng, 9)) {
    case 0:
      return nodes.paragraph.create(
        null,
        text(
          pick(
            rng,
            SNIPPETS.filter((s) => s.trim()),
          ),
        ),
      );
    case 1:
      return nodes.heading.create({ level: 1 + int(rng, 6) }, text("New head"));
    case 2:
      return nodes.horizontal_rule.create();
    case 3:
      return nodes.code_block.create(
        { info: pick(rng, ["", "js"]), fence: pick(rng, [null, "```", "~~~"]) },
        text(pick(rng, ["x = 1", "```\nin", "  a\n\n b"])),
      );
    case 4:
      return nodes.math_block.create({ tex: pick(rng, ["x^2", "a\nb", ""]) });
    case 5:
      return nodes.table.create(null, [
        nodes.table_row.create(null, [
          nodes.table_header.create(null, text("H")),
          nodes.table_header.create(),
        ]),
        nodes.table_row.create(null, [
          nodes.table_cell.create(null, text("a|b")),
          nodes.table_cell.create(null, text("c")),
        ]),
      ]);
    case 6:
      return nodes.bullet_list.create({ marker: pick(rng, ["-", "*", "+"]) }, [
        nodes.list_item.create(null, nodes.paragraph.create(null, text("item"))),
      ]);
    case 7:
      return nodes.blockquote.create(null, nodes.paragraph.create(null, text("quoted")));
    default:
      return nodes.paragraph.create();
  }
}

/** Typing: the text takes the marks at the position, like the editor's stored marks. */
function type(tr: Transform, text: string, from: number, to: number): void {
  const $from = tr.doc.resolve(from);
  tr.replaceWith(from, to, schema.text(text, $from.parent.type.spec.code ? [] : $from.marks()));
}

function typeText(rng: Rng, tr: Transform): string | null {
  const t = someTextblock(rng, tr.doc);
  if (!t) return null;
  const code = t.node.type.spec.code;
  const text = pick(rng, SNIPPETS) + (code && rng() < 0.3 ? "\n" : "");
  type(tr, text, t.at, t.at);
  return `type ${JSON.stringify(text)}`;
}

function deleteInside(rng: Rng, tr: Transform): string | null {
  const t = someTextblock(rng, tr.doc);
  if (!t || t.to === t.from) return null;
  const from = t.from + int(rng, t.to - t.from);
  tr.delete(from, Math.min(t.to, from + 1 + int(rng, 6)));
  return "delete";
}

function deleteAcross(rng: Rng, tr: Transform): string | null {
  const a = someTextblock(rng, tr.doc);
  const b = someTextblock(rng, tr.doc);
  if (!a || !b || a.at === b.at) return null;
  tr.delete(Math.min(a.at, b.at), Math.max(a.at, b.at));
  return "delete across";
}

function split(rng: Rng, tr: Transform): string | null {
  const t = someTextblock(rng, tr.doc);
  if (!t || t.node.type.spec.code) return null;
  const depth = 1 + int(rng, Math.min(3, tr.doc.resolve(t.at).depth));
  if (!canSplit(tr.doc, t.at, depth)) return null;
  tr.split(t.at, depth);
  return `split ${depth}`;
}

function join(rng: Rng, tr: Transform): string | null {
  const b = pick(rng, blocks(tr.doc));
  if (!b || !canJoin(tr.doc, b.pos)) return null;
  tr.join(b.pos);
  return `join ${b.node.type.name}`;
}

function lift(rng: Rng, tr: Transform): string | null {
  const t = someTextblock(rng, tr.doc);
  const range = t && tr.doc.resolve(t.at).blockRange();
  const target = range && liftTarget(range);
  if (!range || target == null) return null;
  tr.lift(range, target);
  return "lift";
}

function wrap(rng: Rng, tr: Transform): string | null {
  const a = someTextblock(rng, tr.doc);
  const b = someTextblock(rng, tr.doc);
  if (!a || !b) return null;
  const range = tr.doc
    .resolve(Math.min(a.at, b.at))
    .blockRange(tr.doc.resolve(Math.max(a.at, b.at)));
  if (!range) return null;
  const kind = pick(rng, [nodes.blockquote, nodes.bullet_list, nodes.ordered_list]);
  const attrs =
    kind === nodes.bullet_list
      ? { marker: pick(rng, ["-", "*", "+"]) }
      : kind === nodes.ordered_list
        ? { start: pick(rng, [1, 3]), delim: pick(rng, [".", ")"]) }
        : null;
  const wrapping = findWrapping(range, kind, attrs);
  if (!wrapping) return null;
  tr.wrap(range, wrapping);
  return `wrap ${kind.name}`;
}

/** Drag and drop: the block keeps its id and lands anywhere, possibly in another container. */
function move(rng: Rng, tr: Transform): string | null {
  const b = pick(rng, blocks(tr.doc));
  if (!b) return null;
  const slice = tr.doc.slice(b.pos, b.pos + b.node.nodeSize);
  tr.delete(b.pos, b.pos + b.node.nodeSize);
  const target = pick(rng, blocks(tr.doc));
  const at = target ? (rng() < 0.5 ? target.pos : target.pos + target.node.nodeSize) : 0;
  tr.replace(at, at, new Slice(slice.content, 0, 0));
  return `move ${b.node.type.name}`;
}

/** An internal copy that keeps the id, as a paste without clean-up would. */
function duplicate(rng: Rng, tr: Transform): string | null {
  const candidates = blocks(tr.doc).filter((b) => b.node.type.name !== "list_item");
  const b = pick(rng, candidates);
  if (!b) return null;
  tr.insert(b.pos + b.node.nodeSize, b.node);
  return `duplicate ${b.node.type.name}`;
}

function mark(rng: Rng, tr: Transform): string | null {
  const a = someTextblock(rng, tr.doc);
  const b = someTextblock(rng, tr.doc);
  if (!a || !b || a.at === b.at) return null;
  const chosen = randomMark(rng);
  const [from, to] = [Math.min(a.at, b.at), Math.max(a.at, b.at)];
  // The editor has no command that puts an HTML tag around text; one that would cross raw tags
  // (`<span>` here, `</span>` outside) cannot be written as HTML.
  let crosses = false;
  tr.doc.nodesBetween(from, to, (node) => {
    if (node.type.name === "html_inline") crosses = true;
  });
  if (chosen.type.name === "html_tag" && crosses) return null;
  if (rng() < 0.3) tr.removeMark(from, to, chosen.type);
  else tr.addMark(from, to, chosen);
  return `mark ${chosen.type.name}`;
}

function changeAttrs(rng: Rng, tr: Transform): string | null {
  const b = pick(rng, blocks(tr.doc));
  if (!b) return null;
  const { node, pos } = b;
  const set = (attrs: Record<string, unknown>) =>
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
  switch (node.type.name) {
    case "heading":
      if (rng() < 0.5) set({ level: 1 + int(rng, 6) });
      else tr.setNodeMarkup(pos, nodes.paragraph, { sid: node.attrs.sid });
      return "heading level";
    case "paragraph": {
      const $pos = tr.doc.resolve(pos);
      if ($pos.parent.type.name === "list_item" && $pos.index() === 0) return null;
      tr.setNodeMarkup(pos, nodes.heading, {
        sid: node.attrs.sid,
        level: 1 + int(rng, 6),
        style: pick(rng, ["atx", "setext"]),
      });
      return "to heading";
    }
    case "list_item":
      set({ checked: pick(rng, [null, true, false]) });
      return "task box";
    case "ordered_list":
      set({ start: pick(rng, [0, 1, 2, 9, 10]) });
      return "list start";
    case "bullet_list":
      set({ tight: !node.attrs.tight });
      return "tight";
    case "code_block":
      set({ info: pick(rng, ["", "py", "a`b"]) });
      return "code info";
    case "blockquote":
      set({ alert: pick(rng, [null, "note", "warning"]) });
      return "alert";
    case "math_block":
      set({ tex: pick(rng, ["y", "a\nb", "$$"]) });
      return "tex";
    default:
      return null;
  }
}

function changeTable(rng: Rng, tr: Transform): string | null {
  const found = pick(
    rng,
    blocks(tr.doc).filter((b) => b.node.type.name === "table"),
  );
  if (!found) return null;
  const { node: table, pos } = found;
  const rowPos = (index: number) => {
    let at = pos + 1;
    for (let i = 0; i < index; i++) at += table.child(i).nodeSize;
    return at;
  };
  switch (int(rng, 5)) {
    case 0: {
      const cells: Node[] = [];
      table.child(0).forEach((cell) => {
        const content = rng() < 0.5 ? schema.text("n") : undefined;
        cells.push(nodes.table_cell.create({ align: cell.attrs.align }, content));
      });
      tr.insert(rowPos(1 + int(rng, table.childCount)), nodes.table_row.create(null, cells));
      return "add row";
    }
    case 1: {
      if (table.childCount < 2) return null;
      const index = 1 + int(rng, table.childCount - 1);
      tr.delete(rowPos(index), rowPos(index + 1));
      return "delete row";
    }
    case 2: {
      const rows: Node[] = [];
      table.forEach((row, _offset, i) => {
        const cells: Node[] = [];
        row.forEach((cell) => {
          cells.push(cell);
        });
        const header = i === 0;
        const cell = (header ? nodes.table_header : nodes.table_cell).create(
          null,
          header ? schema.text("New") : undefined,
        );
        rows.push(row.copy(Fragment.from([...cells, cell])));
      });
      tr.replaceWith(pos, pos + table.nodeSize, table.copy(Fragment.from(rows)));
      return "add column";
    }
    case 3: {
      // As pasting blocks into a cell does: the rows after the cut make a table with no header.
      if (table.childCount < 2) return null;
      const index = 1 + int(rng, table.childCount - 1);
      tr.split(rowPos(index));
      return "split table";
    }
    default: {
      const align = pick(rng, [null, "left", "center", "right"]);
      // Markup changes keep every size, so the positions in `table` stay right.
      table.forEach((row, offset) => {
        const cell = pos + 1 + offset + 1;
        tr.setNodeMarkup(cell, undefined, { ...row.child(0).attrs, align });
      });
      return "align";
    }
  }
}

function insertBlock(rng: Rng, tr: Transform): string | null {
  const b = pick(rng, blocks(tr.doc));
  if (!b) return null;
  const node = newBlock(rng);
  tr.insert(rng() < 0.5 ? b.pos : b.pos + b.node.nodeSize, node);
  return `new ${node.type.name}`;
}

function insertBreak(rng: Rng, tr: Transform): string | null {
  const t = someTextblock(rng, tr.doc);
  if (!t || t.node.type.spec.code || TABLE_PARTS.has(t.node.type.name)) return null;
  const node =
    rng() < 0.5
      ? nodes.soft_break.create()
      : nodes.hard_break.create({ markup: pick(rng, ["\\", "  ", "<br>"]) });
  tr.insert(t.at, node);
  return `insert ${node.type.name}`;
}

function replaceText(rng: Rng, tr: Transform): string | null {
  const t = someTextblock(rng, tr.doc);
  if (!t || t.from === t.to) return null;
  type(tr, pick(rng, ["replaced", "1. x", "# h", "a  b", "z"]), t.from, t.to);
  return "replace text";
}

function deleteBlock(rng: Rng, tr: Transform): string | null {
  const b = pick(
    rng,
    blocks(tr.doc).filter((b) => b.depth > 0 || tr.doc.childCount > 1),
  );
  if (!b) return null;
  tr.delete(b.pos, b.pos + b.node.nodeSize);
  return `delete ${b.node.type.name}`;
}

/** Inverts the last few steps of the transaction, as undo in the middle of a session does. */
function undoSome(rng: Rng, tr: Transform): string | null {
  const count = tr.steps.length;
  if (!count) return null;
  const k = 1 + int(rng, count);
  for (let i = count - 1; i >= count - k; i--) {
    const inverted = (tr.steps[i] as Transform["steps"][number]).invert(tr.docs[i] as Node);
    const mapped = inverted.map(tr.mapping.slice(i + 1));
    if (mapped) tr.maybeStep(mapped);
  }
  return `undo ${k}`;
}

const OPERATIONS: [weight: number, run: (rng: Rng, tr: Transform) => string | null][] = [
  [3, typeText],
  [2, deleteInside],
  [1, deleteAcross],
  [2, split],
  [1, join],
  [1, lift],
  [1, wrap],
  [2, move],
  [1, duplicate],
  [1, mark],
  [1, changeAttrs],
  [1, changeTable],
  [1, insertBlock],
  [1, insertBreak],
  [1, replaceText],
  [1, deleteBlock],
  [1, undoSome],
];
const TOTAL = OPERATIONS.reduce((sum, [weight]) => sum + weight, 0);

/** Applies one random operation to `tr`. Returns its name, or null when none applied. */
export function randomEdit(rng: Rng, tr: Transform): string | null {
  let roll = int(rng, TOTAL);
  for (const [weight, run] of OPERATIONS) {
    roll -= weight;
    if (roll >= 0) continue;
    const start = tr.steps.length;
    try {
      return run(rng, tr);
    } catch {
      // Steps that do not fit the schema are refused, as in the editor: the whole edit, not
      // only the step that failed.
      for (let i = tr.steps.length - 1; i >= start; i--)
        tr.step((tr.steps[i] as Transform["steps"][number]).invert(tr.docs[i] as Node));
      return null;
    }
  }
  return null;
}
